import type { FunctionProblemSpec, SpecType } from '@ip/shared'
import { CASES_FILE, fill } from './common'

/** The candidate's file; the runner is a second file of `package main`. */
export const GO_SOLUTION_FILE = 'solution.go'
export const GO_RUNNER_FILE = 'ip_runner.go'

export const GO_TYPE: Readonly<Record<SpecType, string>> = {
  int: 'int',
  bool: 'bool',
  string: 'string',
  'int[]': '[]int',
  'string[]': '[]string',
  'int[][]': '[][]int',
}

const READER: Readonly<Record<SpecType, string>> = {
  int: 'readInt',
  bool: 'readBool',
  string: 'readString',
  'int[]': 'readInts',
  'string[]': 'readStrings',
  'int[][]': 'readMatrix',
}

const CANON: Readonly<Record<SpecType, string>> = {
  int: 'ipCanonInt',
  bool: 'ipCanonBool',
  string: 'ipQuote',
  'int[]': 'ipCanonInts',
  'string[]': 'ipCanonStrings',
  'int[][]': 'ipCanonMatrix',
}

// No backticks in this source: the template literal around it would end early.
const TEMPLATE = String.raw`package main

import (
	"bufio"
	"fmt"
	"os"
	"runtime/debug"
	"sort"
	"strconv"
	"strings"
)

const ipDelim = "@@DELIM@@"

type ipJSON struct {
	s string
	p int
}

func (j *ipJSON) ws() {
	for j.p < len(j.s) && (j.s[j.p] == ' ' || j.s[j.p] == '\t' || j.s[j.p] == '\n' || j.s[j.p] == '\r') {
		j.p++
	}
}

func (j *ipJSON) expect(c byte) {
	j.ws()
	if j.p >= len(j.s) || j.s[j.p] != c {
		panic(fmt.Sprintf("bad input: expected '%c'", c))
	}
	j.p++
}

func (j *ipJSON) tryChar(c byte) bool {
	j.ws()
	if j.p < len(j.s) && j.s[j.p] == c {
		j.p++
		return true
	}
	return false
}

func (j *ipJSON) readInt() int {
	j.ws()
	start := j.p
	if j.p < len(j.s) && j.s[j.p] == '-' {
		j.p++
	}
	for j.p < len(j.s) && j.s[j.p] >= '0' && j.s[j.p] <= '9' {
		j.p++
	}
	v, err := strconv.Atoi(j.s[start:j.p])
	if err != nil {
		panic("bad input: expected an integer")
	}
	return v
}

func (j *ipJSON) readBool() bool {
	j.ws()
	if strings.HasPrefix(j.s[j.p:], "true") {
		j.p += 4
		return true
	}
	if strings.HasPrefix(j.s[j.p:], "false") {
		j.p += 5
		return false
	}
	panic("bad input: expected a boolean")
}

func (j *ipJSON) readString() string {
	j.expect('"')
	var b strings.Builder
	for j.p < len(j.s) && j.s[j.p] != '"' {
		c := j.s[j.p]
		j.p++
		if c != '\\' {
			b.WriteByte(c)
			continue
		}
		e := j.s[j.p]
		j.p++
		switch e {
		case 'n':
			b.WriteByte('\n')
		case 't':
			b.WriteByte('\t')
		case 'r':
			b.WriteByte('\r')
		case 'b':
			b.WriteByte('\b')
		case 'f':
			b.WriteByte('\f')
		case 'u':
			n, _ := strconv.ParseUint(j.s[j.p:j.p+4], 16, 32)
			b.WriteRune(rune(n))
			j.p += 4
		default:
			b.WriteByte(e)
		}
	}
	j.expect('"')
	return b.String()
}

func (j *ipJSON) readInts() []int {
	j.expect('[')
	out := []int{}
	if !j.tryChar(']') {
		for {
			out = append(out, j.readInt())
			if !j.tryChar(',') {
				break
			}
		}
		j.expect(']')
	}
	return out
}

func (j *ipJSON) readStrings() []string {
	j.expect('[')
	out := []string{}
	if !j.tryChar(']') {
		for {
			out = append(out, j.readString())
			if !j.tryChar(',') {
				break
			}
		}
		j.expect(']')
	}
	return out
}

func (j *ipJSON) readMatrix() [][]int {
	j.expect('[')
	out := [][]int{}
	if !j.tryChar(']') {
		for {
			out = append(out, j.readInts())
			if !j.tryChar(',') {
				break
			}
		}
		j.expect(']')
	}
	return out
}

func ipQuote(v string) string {
	var b strings.Builder
	b.WriteByte('"')
	for i := 0; i < len(v); i++ {
		c := v[i]
		switch c {
		case '"':
			b.WriteString("\\\"")
		case '\\':
			b.WriteString("\\\\")
		case '\n':
			b.WriteString("\\n")
		case '\r':
			b.WriteString("\\r")
		case '\t':
			b.WriteString("\\t")
		case '\b':
			b.WriteString("\\b")
		case '\f':
			b.WriteString("\\f")
		default:
			if c < 0x20 {
				b.WriteString(fmt.Sprintf("\\u%04x", c))
			} else {
				b.WriteByte(c)
			}
		}
	}
	b.WriteByte('"')
	return b.String()
}

func ipJoin(parts []string) string { return "[" + strings.Join(parts, ",") + "]" }

func ipCanonInt(v int) string { return strconv.Itoa(v) }

func ipCanonBool(v bool) string {
	if v {
		return "true"
	}
	return "false"
}

func ipCanonInts(v []int) string {
	parts := make([]string, 0, len(v))
	for _, x := range v {
		parts = append(parts, strconv.Itoa(x))
	}
	return ipJoin(parts)
}

func ipCanonIntsU(v []int) string {
	c := append([]int(nil), v...)
	sort.Ints(c)
	return ipCanonInts(c)
}

func ipCanonStrings(v []string) string {
	parts := make([]string, 0, len(v))
	for _, x := range v {
		parts = append(parts, ipQuote(x))
	}
	return ipJoin(parts)
}

func ipCanonStringsU(v []string) string {
	c := append([]string(nil), v...)
	sort.Strings(c)
	return ipCanonStrings(c)
}

func ipCanonMatrix(v [][]int) string {
	parts := make([]string, 0, len(v))
	for _, row := range v {
		parts = append(parts, ipCanonInts(row))
	}
	return ipJoin(parts)
}

func ipCanonMatrixRows(v [][]int, sortInner bool) string {
	parts := make([]string, 0, len(v))
	for _, row := range v {
		if sortInner {
			parts = append(parts, ipCanonIntsU(row))
		} else {
			parts = append(parts, ipCanonInts(row))
		}
	}
	sort.Strings(parts)
	return ipJoin(parts)
}

func ipCanonMatrixU(v [][]int) string { return ipCanonMatrixRows(v, false) }
func ipCanonMatrixD(v [][]int) string { return ipCanonMatrixRows(v, true) }

func ipEmit(json string) {
	fmt.Print("\n" + ipDelim + json + "\n")
}

func ipDescribe(r interface{}) string {
	text := fmt.Sprint(r)
	stack := string(debug.Stack())
	if i := strings.Index(stack, "solution.go:"); i >= 0 {
		rest := stack[i+len("solution.go:"):]
		n := 0
		for n < len(rest) && rest[n] >= '0' && rest[n] <= '9' {
			n++
		}
		if n > 0 {
			text += " (solution.go, line " + rest[:n] + ")"
		}
	}
	return text
}

func ipRunCase(index int, args string) {
	defer func() {
		if r := recover(); r != nil {
			ipEmit("{\"i\":" + strconv.Itoa(index) + ",\"error\":" + ipQuote(ipDescribe(r)) + "}")
		}
	}()
	j := &ipJSON{s: args}
	j.expect('[')
@@READ_ARGS@@
	j.expect(']')
	ipResult := @@FUNCTION@@(@@CALL_ARGS@@)
	ipEmit("{\"i\":" + strconv.Itoa(index) + ",\"actual\":" + ipQuote(@@CANON@@(ipResult)) + "}")
}

func main() {
	file, err := os.Open("@@CASES@@")
	if err != nil {
		ipEmit("{\"fatal\":\"cannot read the test cases\"}")
		return
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 1024*1024), 64*1024*1024)
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			continue
		}
		tab := strings.IndexByte(line, '\t')
		index, _ := strconv.Atoi(line[:tab])
		ipRunCase(index, line[tab+1:])
	}
	ipEmit("{\"done\":true}")
}
`

export function goRunner(spec: FunctionProblemSpec, delimiter: string): string {
  const reads = spec.params
    .map((param, i) => {
      const comma = i === 0 ? '' : "\tj.expect(',')\n"
      return `${comma}\ta${i} := j.${READER[param.type]}()`
    })
    .join('\n')
  let canon = CANON[spec.returns]
  if (spec.compare === 'unordered') {
    canon =
      spec.returns === 'int[]'
        ? 'ipCanonIntsU'
        : spec.returns === 'string[]'
          ? 'ipCanonStringsU'
          : 'ipCanonMatrixU'
  } else if (spec.compare === 'unordered_deep') {
    canon = 'ipCanonMatrixD'
  }
  return fill(TEMPLATE, {
    DELIM: delimiter,
    CASES: CASES_FILE,
    READ_ARGS: reads,
    FUNCTION: spec.function,
    CALL_ARGS: spec.params.map((_, i) => `a${i}`).join(', '),
    CANON: canon,
  })
}
