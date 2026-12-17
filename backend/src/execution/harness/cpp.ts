import type { FunctionProblemSpec, SpecType } from '@ip/shared'
import { CASES_FILE, fill } from './common'

// C++ runs as one translation unit: the candidate's code first, the runner appended, so compiler
// line numbers are the candidate's own.

export const CPP_TYPE: Readonly<Record<SpecType, string>> = {
  int: 'int',
  bool: 'bool',
  string: 'std::string',
  'int[]': 'std::vector<int>',
  'string[]': 'std::vector<std::string>',
  'int[][]': 'std::vector<std::vector<int>>',
}

const READER: Readonly<Record<SpecType, string>> = {
  int: 'readInt',
  bool: 'readBool',
  string: 'readString',
  'int[]': 'readIntArray',
  'string[]': 'readStringArray',
  'int[][]': 'readIntMatrix',
}

const TEMPLATE = String.raw`

// ---- runner: not part of your solution -------------------------------------------------
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <exception>
#include <fstream>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace ip {

const char* const DELIM = "@@DELIM@@";

struct Json {
    std::string s;
    size_t p = 0;
    explicit Json(std::string text) : s(std::move(text)) {}

    void ws() { while (p < s.size() && std::isspace(static_cast<unsigned char>(s[p]))) p++; }

    void expect(char c) {
        ws();
        if (p >= s.size() || s[p] != c) throw std::runtime_error(std::string("bad input: expected '") + c + "'");
        p++;
    }

    bool tryChar(char c) {
        ws();
        if (p < s.size() && s[p] == c) { p++; return true; }
        return false;
    }

    int readInt() {
        ws();
        size_t start = p;
        if (p < s.size() && s[p] == '-') p++;
        while (p < s.size() && std::isdigit(static_cast<unsigned char>(s[p]))) p++;
        return std::stoi(s.substr(start, p - start));
    }

    bool readBool() {
        ws();
        if (s.compare(p, 4, "true") == 0) { p += 4; return true; }
        if (s.compare(p, 5, "false") == 0) { p += 5; return false; }
        throw std::runtime_error("bad input: expected a boolean");
    }

    std::string readString() {
        expect('"');
        std::string out;
        while (p < s.size() && s[p] != '"') {
            char c = s[p++];
            if (c != '\\') { out.push_back(c); continue; }
            char e = s[p++];
            switch (e) {
                case 'n': out.push_back('\n'); break;
                case 't': out.push_back('\t'); break;
                case 'r': out.push_back('\r'); break;
                case 'b': out.push_back('\b'); break;
                case 'f': out.push_back('\f'); break;
                case 'u': out.push_back(static_cast<char>(std::stoi(s.substr(p, 4), nullptr, 16))); p += 4; break;
                default: out.push_back(e);
            }
        }
        expect('"');
        return out;
    }

    std::vector<int> readIntArray() {
        expect('[');
        std::vector<int> out;
        if (!tryChar(']')) {
            do { out.push_back(readInt()); } while (tryChar(','));
            expect(']');
        }
        return out;
    }

    std::vector<std::string> readStringArray() {
        expect('[');
        std::vector<std::string> out;
        if (!tryChar(']')) {
            do { out.push_back(readString()); } while (tryChar(','));
            expect(']');
        }
        return out;
    }

    std::vector<std::vector<int>> readIntMatrix() {
        expect('[');
        std::vector<std::vector<int>> out;
        if (!tryChar(']')) {
            do { out.push_back(readIntArray()); } while (tryChar(','));
            expect(']');
        }
        return out;
    }
};

std::string quote(const std::string& v) {
    std::string b = "\"";
    for (char c : v) {
        switch (c) {
            case '"': b += "\\\""; break;
            case '\\': b += "\\\\"; break;
            case '\n': b += "\\n"; break;
            case '\r': b += "\\r"; break;
            case '\t': b += "\\t"; break;
            case '\b': b += "\\b"; break;
            case '\f': b += "\\f"; break;
            default:
                if (static_cast<unsigned char>(c) < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof buf, "\\u%04x", static_cast<unsigned>(static_cast<unsigned char>(c)));
                    b += buf;
                } else {
                    b.push_back(c);
                }
        }
    }
    return b + "\"";
}

std::string join(const std::vector<std::string>& parts) {
    std::string out = "[";
    for (size_t i = 0; i < parts.size(); i++) { if (i) out += ","; out += parts[i]; }
    return out + "]";
}

std::string canon(int v) { return std::to_string(v); }
std::string canon(bool v) { return v ? "true" : "false"; }
std::string canon(const std::string& v) { return quote(v); }

std::string canon(const std::vector<int>& v) {
    std::vector<std::string> parts;
    for (int x : v) parts.push_back(std::to_string(x));
    return join(parts);
}

std::string canon(const std::vector<std::string>& v) {
    std::vector<std::string> parts;
    for (const auto& x : v) parts.push_back(quote(x));
    return join(parts);
}

std::string canon(const std::vector<std::vector<int>>& v) {
    std::vector<std::string> parts;
    for (const auto& row : v) parts.push_back(canon(row));
    return join(parts);
}

std::string canonU(std::vector<int> v) { std::sort(v.begin(), v.end()); return canon(v); }
std::string canonU(std::vector<std::string> v) { std::sort(v.begin(), v.end()); return canon(v); }

std::string canonRows(const std::vector<std::vector<int>>& v, bool sortInner) {
    std::vector<std::string> parts;
    for (const auto& row : v) parts.push_back(sortInner ? canonU(row) : canon(row));
    std::sort(parts.begin(), parts.end());
    return join(parts);
}

std::string canonU(const std::vector<std::vector<int>>& v) { return canonRows(v, false); }
std::string canonD(const std::vector<std::vector<int>>& v) { return canonRows(v, true); }

void emit(const std::string& json) {
    std::cout << "\n" << DELIM << json << "\n";
    std::cout.flush();
}

}  // namespace ip

int main() {
    std::ifstream in("@@CASES@@");
    std::string line;
    while (std::getline(in, line)) {
        if (line.empty()) continue;
        size_t tab = line.find('\t');
        int index = std::stoi(line.substr(0, tab));
        try {
            ip::Json r(line.substr(tab + 1));
            r.expect('[');
@@READ_ARGS@@
            r.expect(']');
            Solution ipSolution;
            auto ipResult = ipSolution.@@FUNCTION@@(@@CALL_ARGS@@);
            ip::emit("{\"i\":" + std::to_string(index) + ",\"actual\":" + ip::quote(ip::@@CANON@@(ipResult)) + "}");
        } catch (const std::exception& e) {
            ip::emit("{\"i\":" + std::to_string(index) + ",\"error\":" + ip::quote(std::string("exception: ") + e.what()) + "}");
        } catch (...) {
            ip::emit("{\"i\":" + std::to_string(index) + ",\"error\":\"unknown exception\"}");
        }
    }
    ip::emit("{\"done\":true}");
    return 0;
}
`

export function cppRunner(spec: FunctionProblemSpec, delimiter: string): string {
  const reads = spec.params
    .map((param, i) => {
      const comma = i === 0 ? '' : "            r.expect(',');\n"
      return `${comma}            ${CPP_TYPE[param.type]} a${i} = r.${READER[param.type]}();`
    })
    .join('\n')
  const canon =
    spec.compare === 'exact' ? 'canon' : spec.compare === 'unordered_deep' ? 'canonD' : 'canonU'
  return fill(TEMPLATE, {
    DELIM: delimiter,
    CASES: CASES_FILE,
    READ_ARGS: reads,
    FUNCTION: spec.function,
    CALL_ARGS: spec.params.map((_, i) => `a${i}`).join(', '),
    CANON: canon,
  })
}
