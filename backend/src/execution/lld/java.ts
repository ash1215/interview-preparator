import { fill } from '../harness/common'
import { LLD_STRESS_FILE, LLD_TESTS_FILE, type LldMode } from './common'

/** The class with `main`. It is a separate file from the candidate's, so their line numbers hold. */
export const JAVA_LLD_RUNNER_FILE = 'IpLldRunner.java'

// Reflection runner for a facade class (DESIGN §8.2). It reads the calls from a data file, makes
// them on the candidate's class and prints what came back behind a random marker. Expected
// values for tests stay in the backend; a stress scenario carries its own rule because the rule
// is checked while the threads run.
const TEMPLATE = String.raw`import java.lang.management.ManagementFactory;
import java.lang.management.ThreadInfo;
import java.lang.management.ThreadMXBean;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;

public class IpLldRunner {
    static final String DELIM = "@@DELIM@@";
    static final String CLASS_NAME = "@@CLASS@@";
    static final String MODE = "@@MODE@@";
    static final long ROUND_TIMEOUT_MS = 3000;
    static final long SCENARIO_BUDGET_MS = 2500;

    // ---- JSON ---------------------------------------------------------------------------

    static final class Json {
        private final String s;
        private int p = 0;

        Json(String s) { this.s = s; }

        static Object parse(String text) {
            Json j = new Json(text);
            Object v = j.value();
            j.ws();
            if (j.p != j.s.length()) throw new IllegalArgumentException("bad JSON at " + j.p);
            return v;
        }

        private void ws() { while (p < s.length() && Character.isWhitespace(s.charAt(p))) p++; }

        private Object value() {
            ws();
            char c = s.charAt(p);
            if (c == '{') return object();
            if (c == '[') return array();
            if (c == '"') return string();
            if (s.startsWith("true", p)) { p += 4; return Boolean.TRUE; }
            if (s.startsWith("false", p)) { p += 5; return Boolean.FALSE; }
            if (s.startsWith("null", p)) { p += 4; return null; }
            return number();
        }

        private Object number() {
            int start = p;
            while (p < s.length() && "+-0123456789.eE".indexOf(s.charAt(p)) >= 0) p++;
            String t = s.substring(start, p);
            if (t.indexOf('.') >= 0 || t.indexOf('e') >= 0 || t.indexOf('E') >= 0) return Double.valueOf(t);
            return Long.valueOf(t);
        }

        private String string() {
            p++;
            StringBuilder b = new StringBuilder();
            while (s.charAt(p) != '"') {
                char c = s.charAt(p++);
                if (c != '\\') { b.append(c); continue; }
                char e = s.charAt(p++);
                switch (e) {
                    case 'n': b.append('\n'); break;
                    case 't': b.append('\t'); break;
                    case 'r': b.append('\r'); break;
                    case 'b': b.append('\b'); break;
                    case 'f': b.append('\f'); break;
                    case 'u': b.append((char) Integer.parseInt(s.substring(p, p + 4), 16)); p += 4; break;
                    default: b.append(e);
                }
            }
            p++;
            return b.toString();
        }

        private List<Object> array() {
            p++;
            List<Object> items = new ArrayList<>();
            ws();
            if (s.charAt(p) == ']') { p++; return items; }
            while (true) {
                items.add(value());
                ws();
                char c = s.charAt(p++);
                if (c == ']') return items;
                if (c != ',') throw new IllegalArgumentException("bad JSON at " + p);
            }
        }

        private Map<String, Object> object() {
            p++;
            Map<String, Object> out = new java.util.LinkedHashMap<>();
            ws();
            if (s.charAt(p) == '}') { p++; return out; }
            while (true) {
                ws();
                String key = string();
                ws();
                if (s.charAt(p++) != ':') throw new IllegalArgumentException("bad JSON at " + p);
                out.put(key, value());
                ws();
                char c = s.charAt(p++);
                if (c == '}') return out;
                if (c != ',') throw new IllegalArgumentException("bad JSON at " + p);
            }
        }
    }

    static String quote(String v) {
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < v.length(); i++) {
            char c = v.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                case '\b': b.append("\\b"); break;
                case '\f': b.append("\\f"); break;
                default:
                    if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        return b.append('"').toString();
    }

    /** The compact JSON text of a value the candidate's code returned. */
    static String canon(Object v) {
        if (v == null) return "null";
        if (v instanceof Boolean) return ((Boolean) v) ? "true" : "false";
        if (v instanceof Number) return v.toString();
        if (v instanceof CharSequence || v instanceof Character) return quote(v.toString());
        List<String> parts = new ArrayList<>();
        if (v instanceof int[]) { for (int x : (int[]) v) parts.add(Integer.toString(x)); }
        else if (v instanceof long[]) { for (long x : (long[]) v) parts.add(Long.toString(x)); }
        else if (v instanceof boolean[]) { for (boolean x : (boolean[]) v) parts.add(x ? "true" : "false"); }
        else if (v instanceof Object[]) { for (Object x : (Object[]) v) parts.add(canon(x)); }
        else if (v instanceof Collection) { for (Object x : (Collection<?>) v) parts.add(canon(x)); }
        else return quote(String.valueOf(v));
        return "[" + String.join(",", parts) + "]";
    }

    static void emit(String json) {
        synchronized (System.out) {
            System.out.print("\n" + DELIM + json + "\n");
            System.out.flush();
        }
    }

    static String describe(Throwable t) {
        while (t instanceof InvocationTargetException && t.getCause() != null) t = t.getCause();
        String text = t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage());
        for (StackTraceElement f : t.getStackTrace()) {
            String cn = f.getClassName();
            if (cn.startsWith("IpLldRunner") || cn.startsWith("java.") || cn.startsWith("jdk.")
                    || cn.startsWith("sun.") || cn.startsWith("javax.")) continue;
            if (f.getFileName() != null) return text + " (" + f.getFileName() + ", line " + f.getLineNumber() + ")";
        }
        return text;
    }

    // ---- Calls --------------------------------------------------------------------------

    static Object convert(Object v, Class<?> type) {
        if (type == int.class || type == Integer.class) return ((Number) v).intValue();
        if (type == long.class || type == Long.class) return ((Number) v).longValue();
        if (type == double.class || type == Double.class) return ((Number) v).doubleValue();
        if (type == boolean.class || type == Boolean.class) return (Boolean) v;
        if (type == String.class) return (String) v;
        if (type == int[].class) {
            List<?> l = (List<?>) v;
            int[] out = new int[l.size()];
            for (int i = 0; i < out.length; i++) out[i] = ((Number) l.get(i)).intValue();
            return out;
        }
        if (type == String[].class) {
            List<?> l = (List<?>) v;
            String[] out = new String[l.size()];
            for (int i = 0; i < out.length; i++) out[i] = (String) l.get(i);
            return out;
        }
        if (type == int[][].class) {
            List<?> l = (List<?>) v;
            int[][] out = new int[l.size()][];
            for (int i = 0; i < out.length; i++) out[i] = (int[]) convert(l.get(i), int[].class);
            return out;
        }
        if (type.isAssignableFrom(ArrayList.class) && v instanceof List) {
            List<Object> out = new ArrayList<>();
            for (Object x : (List<?>) v) out.add(x instanceof Long ? (Object) Integer.valueOf(((Long) x).intValue()) : x);
            return out;
        }
        throw new IllegalArgumentException("a parameter of type " + type.getSimpleName()
            + " is not supported by the tests; use int, boolean, String, int[], String[] or int[][]");
    }

    static Object[] convertAll(Class<?>[] types, List<?> args) {
        Object[] out = new Object[types.length];
        for (int i = 0; i < out.length; i++) out[i] = convert(args.get(i), types[i]);
        return out;
    }

    static Object newInstance(Class<?> c, List<?> args) throws Throwable {
        for (Constructor<?> ctor : c.getDeclaredConstructors()) {
            if (ctor.getParameterCount() != args.size()) continue;
            ctor.setAccessible(true);
            try {
                return ctor.newInstance(convertAll(ctor.getParameterTypes(), args));
            } catch (InvocationTargetException e) {
                throw e.getCause() == null ? e : e.getCause();
            }
        }
        throw new NoSuchMethodException("no constructor with " + args.size() + " parameter(s) in " + c.getSimpleName());
    }

    static Method findMethod(Class<?> c, String name, int argc) throws NoSuchMethodException {
        for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
            for (Method m : k.getDeclaredMethods()) {
                if (m.getName().equals(name) && m.getParameterCount() == argc && !m.isSynthetic()) {
                    m.setAccessible(true);
                    return m;
                }
            }
        }
        throw new NoSuchMethodException("no method " + name + " with " + argc + " parameter(s) in " + c.getSimpleName());
    }

    /** A call on the facade class, resolved once so the threads do not repeat the lookup. */
    static final class Call {
        final Method method;
        final Object[] args;
        final String label;

        Call(Class<?> c, Map<String, Object> spec) throws Exception {
            String name = (String) spec.get("call");
            List<?> raw = (List<?>) spec.get("args");
            this.method = findMethod(c, name, raw.size());
            this.args = convertAll(method.getParameterTypes(), raw);
            this.label = name;
        }

        Object on(Object target) throws Throwable {
            try {
                return method.invoke(target, args);
            } catch (InvocationTargetException e) {
                throw e.getCause() == null ? e : e.getCause();
            }
        }
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> list(Object o) { return o == null ? new ArrayList<>() : (List<Map<String, Object>>) o; }

    // ---- Tests --------------------------------------------------------------------------

    static void runTests(Class<?> facade, List<String> lines) {
        for (String line : lines) {
            if (line.isEmpty()) continue;
            @SuppressWarnings("unchecked")
            Map<String, Object> test = (Map<String, Object>) Json.parse(line);
            int index = ((Number) test.get("i")).intValue();
            Object instance;
            try {
                instance = newInstance(facade, (List<?>) test.get("construct"));
            } catch (Throwable t) {
                emit("{\"i\":" + index + ",\"ctorError\":" + quote(describe(t)) + "}");
                continue;
            }
            StringBuilder steps = new StringBuilder();
            for (Map<String, Object> step : list(test.get("steps"))) {
                if (steps.length() > 0) steps.append(',');
                try {
                    Object result = new Call(facade, step).on(instance);
                    steps.append("{\"r\":").append(quote(canon(result))).append('}');
                } catch (Throwable t) {
                    steps.append("{\"e\":").append(quote(describe(t))).append('}');
                }
            }
            emit("{\"i\":" + index + ",\"steps\":[" + steps + "]}");
        }
    }

    // ---- Stress -------------------------------------------------------------------------

    /** Why the threads did not finish: a real lock cycle when the JVM can see one. */
    static String stuckReason() {
        ThreadMXBean bean = ManagementFactory.getThreadMXBean();
        long[] ids = bean.findDeadlockedThreads();
        if (ids != null && ids.length > 0) {
            StringBuilder b = new StringBuilder("deadlock: ");
            int shown = 0;
            for (ThreadInfo info : bean.getThreadInfo(ids)) {
                if (info == null) continue;
                // Threads stuck in an earlier round stay stuck; a handful says enough.
                if (shown++ == 4) {
                    b.append("and ").append(ids.length - 4).append(" more");
                    break;
                }
                b.append(info.getThreadName()).append(" waits for a lock held by ").append(info.getLockOwnerName()).append("; ");
            }
            return b.toString().trim();
        }
        return "the threads did not finish within " + ROUND_TIMEOUT_MS + " ms (a deadlock or an endless wait)";
    }

    /** null when the round held, otherwise what broke. */
    static String stressRound(Class<?> facade, Map<String, Object> sc, int round) throws Throwable {
        Object instance = newInstance(facade, (List<?>) sc.get("construct"));
        for (Map<String, Object> step : list(sc.get("setup"))) new Call(facade, step).on(instance);

        int threads = ((Number) sc.get("threads")).intValue();
        int iterations = ((Number) sc.get("iterations")).intValue();
        List<Call> ops = new ArrayList<>();
        for (Map<String, Object> op : list(sc.get("ops"))) ops.add(new Call(facade, op));

        CyclicBarrier barrier = new CyclicBarrier(threads);
        ConcurrentLinkedQueue<String> results = new ConcurrentLinkedQueue<>();
        ConcurrentLinkedQueue<String> errors = new ConcurrentLinkedQueue<>();
        List<Thread> workers = new ArrayList<>();
        for (int t = 0; t < threads; t++) {
            final Call op = ops.get(t % ops.size());
            Thread worker = new Thread(() -> {
                try {
                    barrier.await(ROUND_TIMEOUT_MS, TimeUnit.MILLISECONDS);
                } catch (Exception e) {
                    return;
                }
                for (int k = 0; k < iterations; k++) {
                    try {
                        results.add(canon(op.on(instance)));
                    } catch (Throwable e) {
                        errors.add(describe(e));
                    }
                }
            }, "worker-" + t);
            worker.setDaemon(true);
            workers.add(worker);
        }
        for (Thread w : workers) w.start();
        long deadline = System.currentTimeMillis() + ROUND_TIMEOUT_MS;
        for (Thread w : workers) {
            w.join(Math.max(1, deadline - System.currentTimeMillis()));
            if (w.isAlive()) return "round " + (round + 1) + ": " + stuckReason();
        }

        if (!errors.isEmpty()) {
            return "round " + (round + 1) + ": " + errors.size() + " call(s) threw while the threads ran together; the first: " + errors.peek();
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> count = (Map<String, Object>) sc.get("resultCount");
        if (count != null) {
            String want = (String) count.get("value");
            int times = ((Number) count.get("times")).intValue();
            int seen = 0;
            for (String r : results) if (r.equals(want)) seen++;
            if (seen != times) {
                return "round " + (round + 1) + ": " + seen + " of " + results.size() + " calls returned " + want
                    + ", but exactly " + times + " must";
            }
        }
        for (Map<String, Object> check : list(sc.get("final"))) {
            Call call = new Call(facade, check);
            String got = canon(call.on(instance));
            String want = (String) check.get("expect");
            if (!got.equals(want)) {
                return "round " + (round + 1) + ": after the threads finished " + call.label + " returned " + got
                    + ", expected " + want;
            }
        }
        return null;
    }

    static void runStress(Class<?> facade, List<String> lines) {
        for (String line : lines) {
            if (line.isEmpty()) continue;
            @SuppressWarnings("unchecked")
            Map<String, Object> sc = (Map<String, Object>) Json.parse(line);
            int index = ((Number) sc.get("i")).intValue();
            int rounds = ((Number) sc.get("rounds")).intValue();

            // One plain pass on one thread first: a method that throws here is a bug, not a race.
            try {
                Object instance = newInstance(facade, (List<?>) sc.get("construct"));
                for (Map<String, Object> step : list(sc.get("setup"))) new Call(facade, step).on(instance);
                for (Map<String, Object> op : list(sc.get("ops"))) new Call(facade, op).on(instance);
            } catch (Throwable t) {
                emit("{\"i\":" + index + ",\"error\":" + quote("before any threading: " + describe(t)) + "}");
                continue;
            }

            long started = System.currentTimeMillis();
            String failure = null;
            int done = 0;
            try {
                for (int r = 0; r < rounds && failure == null; r++) {
                    if (r > 0 && System.currentTimeMillis() - started > SCENARIO_BUDGET_MS) break;
                    failure = stressRound(facade, sc, r);
                    done++;
                }
            } catch (Throwable t) {
                failure = describe(t);
            }
            if (failure == null) emit("{\"i\":" + index + ",\"ok\":true,\"detail\":" + quote(done + " round(s) held") + "}");
            else emit("{\"i\":" + index + ",\"ok\":false,\"detail\":" + quote(failure) + "}");
        }
    }

    public static void main(String[] args) throws Exception {
        Class<?> facade;
        try {
            facade = Class.forName(CLASS_NAME);
        } catch (ClassNotFoundException e) {
            emit("{\"fatal\":" + quote("the workspace has no class named " + CLASS_NAME + " (it belongs in " + CLASS_NAME + ".java)") + "}");
            System.exit(0);
            return;
        }
        List<String> lines = Files.readAllLines(Paths.get("@@DATA@@"), StandardCharsets.UTF_8);
        if (MODE.equals("stress")) runStress(facade, lines); else runTests(facade, lines);
        emit("{\"done\":true}");
        System.out.flush();
        // Worker threads of a deadlocked round may still be alive.
        System.exit(0);
    }
}
`

export function javaLldRunner(className: string, mode: LldMode, delimiter: string): string {
  return fill(TEMPLATE, {
    DELIM: delimiter,
    CLASS: className,
    MODE: mode,
    DATA: mode === 'stress' ? LLD_STRESS_FILE : LLD_TESTS_FILE,
  })
}
