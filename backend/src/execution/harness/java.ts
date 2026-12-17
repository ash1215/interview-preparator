import type { FunctionProblemSpec, SpecType } from '@ip/shared'
import { CASES_FILE, fill } from './common'

/** The candidate's class `Solution`. The runner is a separate class, so line numbers are untouched. */
export const JAVA_SOLUTION_FILE = 'Solution.java'
export const JAVA_RUNNER_FILE = 'Main.java'

export const JAVA_TYPE: Readonly<Record<SpecType, string>> = {
  int: 'int',
  bool: 'boolean',
  string: 'String',
  'int[]': 'int[]',
  'string[]': 'String[]',
  'int[][]': 'int[][]',
}

const READER: Readonly<Record<SpecType, string>> = {
  int: 'readInt',
  bool: 'readBool',
  string: 'readString',
  'int[]': 'readIntArray',
  'string[]': 'readStringArray',
  'int[][]': 'readIntMatrix',
}

const TEMPLATE = String.raw`import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class Main {
    static final String DELIM = "@@DELIM@@";

    static final class IpJson {
        private final String s;
        private int p = 0;

        IpJson(String s) { this.s = s; }

        private void ws() { while (p < s.length() && Character.isWhitespace(s.charAt(p))) p++; }

        void expect(char c) {
            ws();
            if (p >= s.length() || s.charAt(p) != c) throw new IllegalArgumentException("bad input: expected '" + c + "' at " + p);
            p++;
        }

        private boolean tryChar(char c) {
            ws();
            if (p < s.length() && s.charAt(p) == c) { p++; return true; }
            return false;
        }

        int readInt() {
            ws();
            int start = p;
            if (p < s.length() && s.charAt(p) == '-') p++;
            while (p < s.length() && Character.isDigit(s.charAt(p))) p++;
            return Integer.parseInt(s.substring(start, p));
        }

        boolean readBool() {
            ws();
            if (s.startsWith("true", p)) { p += 4; return true; }
            if (s.startsWith("false", p)) { p += 5; return false; }
            throw new IllegalArgumentException("bad input: expected a boolean at " + p);
        }

        String readString() {
            expect('"');
            StringBuilder b = new StringBuilder();
            while (p < s.length() && s.charAt(p) != '"') {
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
            expect('"');
            return b.toString();
        }

        int[] readIntArray() {
            expect('[');
            List<Integer> items = new ArrayList<>();
            if (!tryChar(']')) {
                do { items.add(readInt()); } while (tryChar(','));
                expect(']');
            }
            int[] out = new int[items.size()];
            for (int i = 0; i < out.length; i++) out[i] = items.get(i);
            return out;
        }

        String[] readStringArray() {
            expect('[');
            List<String> items = new ArrayList<>();
            if (!tryChar(']')) {
                do { items.add(readString()); } while (tryChar(','));
                expect(']');
            }
            return items.toArray(new String[0]);
        }

        int[][] readIntMatrix() {
            expect('[');
            List<int[]> items = new ArrayList<>();
            if (!tryChar(']')) {
                do { items.add(readIntArray()); } while (tryChar(','));
                expect(']');
            }
            return items.toArray(new int[0][]);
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

    static String join(List<String> parts) { return "[" + String.join(",", parts) + "]"; }

    static String canon(int v) { return Integer.toString(v); }
    static String canon(boolean v) { return v ? "true" : "false"; }
    static String canon(String v) { return v == null ? "null" : quote(v); }

    static String canon(int[] v) {
        if (v == null) return "null";
        List<String> parts = new ArrayList<>();
        for (int x : v) parts.add(Integer.toString(x));
        return join(parts);
    }

    static String canon(String[] v) {
        if (v == null) return "null";
        List<String> parts = new ArrayList<>();
        for (String x : v) parts.add(canon(x));
        return join(parts);
    }

    static String canon(int[][] v) {
        if (v == null) return "null";
        List<String> parts = new ArrayList<>();
        for (int[] row : v) parts.add(canon(row));
        return join(parts);
    }

    static String canonU(int[] v) {
        if (v == null) return "null";
        int[] copy = v.clone();
        Arrays.sort(copy);
        return canon(copy);
    }

    static String canonU(String[] v) {
        if (v == null) return "null";
        String[] copy = v.clone();
        Arrays.sort(copy);
        return canon(copy);
    }

    static String canonU(int[][] v) { return canonRows(v, false); }
    static String canonD(int[][] v) { return canonRows(v, true); }

    private static String canonRows(int[][] v, boolean sortInner) {
        if (v == null) return "null";
        List<String> parts = new ArrayList<>();
        for (int[] row : v) parts.add(sortInner ? canonU(row) : canon(row));
        parts.sort(null);
        return join(parts);
    }

    static void emit(String json) {
        System.out.print("\n" + DELIM + json + "\n");
        System.out.flush();
    }

    static String describe(Throwable t) {
        String text = t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage());
        for (StackTraceElement frame : t.getStackTrace()) {
            if (frame.getClassName().equals("Solution")) {
                return text + " (Solution.java, line " + frame.getLineNumber() + ")";
            }
        }
        return text;
    }

    public static void main(String[] args) throws Exception {
        List<String> lines = Files.readAllLines(Paths.get("@@CASES@@"), StandardCharsets.UTF_8);
        for (String line : lines) {
            if (line.isEmpty()) continue;
            int tab = line.indexOf('\t');
            int index = Integer.parseInt(line.substring(0, tab));
            try {
                IpJson r = new IpJson(line.substring(tab + 1));
                r.expect('[');
@@READ_ARGS@@
                r.expect(']');
                Solution ipSolution = new Solution();
                @@RETURN_TYPE@@ ipResult = ipSolution.@@FUNCTION@@(@@CALL_ARGS@@);
                emit("{\"i\":" + index + ",\"actual\":" + quote(@@CANON@@(ipResult)) + "}");
            } catch (Throwable t) {
                emit("{\"i\":" + index + ",\"error\":" + quote(describe(t)) + "}");
            }
        }
        emit("{\"done\":true}");
    }
}
`

export function javaRunner(spec: FunctionProblemSpec, delimiter: string): string {
  const reads = spec.params
    .map((param, i) => {
      const comma = i === 0 ? '' : "                r.expect(',');\n"
      return `${comma}                ${JAVA_TYPE[param.type]} a${i} = r.${READER[param.type]}();`
    })
    .join('\n')
  const canon =
    spec.compare === 'exact' ? 'canon' : spec.compare === 'unordered_deep' ? 'canonD' : 'canonU'
  return fill(TEMPLATE, {
    DELIM: delimiter,
    CASES: CASES_FILE,
    READ_ARGS: reads,
    RETURN_TYPE: JAVA_TYPE[spec.returns],
    FUNCTION: spec.function,
    CALL_ARGS: spec.params.map((_, i) => `a${i}`).join(', '),
    CANON: canon,
  })
}
