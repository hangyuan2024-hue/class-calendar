// 把 Clang / Python 的英文报错讲成中文（只翻译，不改编译器的判断；原话照样能看到）
const T = (s) => ({ "int *": "int 变量的地址", "char *": "字符串（字符数组）", "const char *": "字符串", "double *": "double 变量的地址", "float *": "float 变量的地址", "'": "" }[s] || s);
const R = [
  [/^expected ';' (after|at end|in)/, "少了分号 ;，补在标出来的地方"],
  [/^expected '\}'/, "大括号没配对：少了一个 }"], [/^extraneous closing brace/, "多了一个 }，或者前面少了一个 {"],
  [/^expected '\)'/, "圆括号没配对：少了一个 )"], [/^expected '\]'/, "方括号没配对：少了一个 ]"], [/^expected '\('/, "这里少了一个 ("],
  [/^expected expression/, "这里应该有一个值或算式，但没有写，或者前面多了符号"], [/^expected identifier or '\('/, "这里应该是一个名字。常见原因：前面多了一个 }，或者语句写到函数外面去了"],
  [/^expected unqualified-id/, "语句写到函数外面去了，或者前面多了一个 } 或分号"], [/^expected function body after function declarator/, "函数后面要接 { … }，声明的话末尾加分号"],
  [/^unexpected character <U\+(\w+)>|^treating Unicode character <U\+(\w+)>/, (m) => { const c = String.fromCodePoint(parseInt(m[1] || m[2], 16)); return `混进了中文符号「${c}」，换成英文半角的`; }],
  [/^non-ASCII characters are not allowed outside/, "混进了中文符号或中文空格，换成英文半角的"],
  [/^missing terminating '"' character/, "字符串的引号没写完，少了结尾的 \""], [/^missing terminating/, "引号没有成对"],
  [/^use of undeclared identifier '(cout|cin|endl|string|vector|map|set|sort|max|min|swap|getline|queue|stack|pair)'/, (m) => `「${m[1]}」在标准库里：检查有没有 #include 对应的头文件，并写上 using namespace std;（或者写成 std::${m[1]}）`],
  [/^use of undeclared identifier '(\w+)'; did you mean '(.+?)'\?/, (m) => `「${m[1]}」没有定义，是不是想写「${m[2]}」`], [/^use of undeclared identifier '(\w+)'/, (m) => `「${m[1]}」没有定义：名字拼错了，或者忘了先声明`],
  [/^unknown type name '(\w+)'; did you mean '(.+?)'\?/, (m) => `没有「${m[1]}」这种类型，是不是想写「${m[2]}」`], [/^unknown type name '(\w+)'/, (m) => `没有「${m[1]}」这种类型：拼错了，或者少了 #include`],
  [/^no template named '(\w+)'/, (m) => `「${m[1]}」没找到：少了 #include <${m[1]}>，或者少了 using namespace std;`],
  [/^call to undeclared (?:library )?function 'gets'/, "gets 会写爆数组，C11 起已经从 C 语言里删掉了。换成 fgets(s, sizeof s, stdin)"],
  [/^call to undeclared (?:library )?function '(\w+)'/, (m) => { const h = HEAD[m[1]]; return `函数「${m[1]}」没有声明：${h ? `在开头加上 #include <${h}>` : "名字拼错了，或者少了 #include，或者自己写的函数要放在前面"}`; }],
  [/^'([\w./]+)' file not found/, (m) => `没有「${m[1]}」这个头文件。${/windows|graphics|easyx|conio/i.test(m[1]) ? "这是 Windows 专用的，网页里没有" : "检查拼写；自己写的 .h 暂时不支持"}`],
  [/^format specifies type '([^']+)' but the argument has type '([^']+)'/, (m) => /\*$/.test(m[1]) && !/\*$/.test(m[2]) && m[1] !== "char *" ? `scanf 要的是变量的地址：在变量前面加 &` : `格式符和值对不上：格式符要「${T(m[1])}」，你给的是「${T(m[2])}」`],
  [/^more '%' conversions than data arguments/, "格式符 % 的个数比后面给的值多"], [/^data argument not used by format string/, "后面给的值比格式符 % 多，有的没用上"],
  [/^variable '(\w+)' is uninitialized when used/, (m) => `「${m[1]}」还没赋值就用了，里面是乱的数。先给它一个初始值`], [/^variable '(\w+)' (?:is used|may be) uninitialized/, (m) => `「${m[1]}」有时候没赋值就被用了，先给它一个初始值`],
  [/^unused variable '(\w+)'/, (m) => `变量「${m[1]}」定义了没用到，不影响运行`], [/^variable '(\w+)' set but not used/, (m) => `变量「${m[1]}」赋了值但没用到，不影响运行`], [/^unused function '(\w+)'/, (m) => `函数「${m[1]}」写了没用到，不影响运行`],
  [/^using the result of an assignment as a condition/, "条件里写成了一个 =（赋值）。判断相等要用 =="], [/^equality comparison result unused/, "这里写成了 ==（比较），赋值要用一个 ="], [/^expression result unused/, "算出来的结果没有用到，这一句等于没写"],
  [/^(if|while|for) statement has empty body|^(if|for|while) loop has empty body/, "括号后面多了一个分号，后面的语句不归它管了"], [/^while loop has empty body/, "while 后面多了一个分号，循环里什么都不做"],
  [/^non-void function does not return a value( in all control paths)?/, (m) => m[1] ? "这个函数要返回值，但有的情况没写 return" : "这个函数要返回值，但没有写 return"], [/^non-void function '(\w+)' should return a value/, (m) => `「${m[1]}」要返回一个值，return 后面要写上`],
  [/^void function '(\w+)' should not return a value/, (m) => `「${m[1]}」是 void，不能返回值`], [/^'main' must return 'int'/, "main 前面要写 int，不能写 void"],
  [/^too few arguments to function call(?:, expected (\d+), have (\d+))?/, (m) => m[1] ? `参数少了：这个函数要 ${m[1]} 个，只给了 ${m[2]} 个` : "调用函数时参数给少了"], [/^too many arguments to function call(?:, expected (\d+), have (\d+))?/, (m) => m[1] ? `参数多了：这个函数要 ${m[1]} 个，给了 ${m[2]} 个` : "调用函数时参数给多了"],
  [/^redefinition of '(\w+)'/, (m) => `「${m[1]}」定义了两次，改个名字或删掉一个`], [/^conflicting types for '(\w+)'/, (m) => `「${m[1]}」前后两次声明不一样`],
  [/^array index (-?\d+) is past the end of the array \(that has type '([^']+)'/, (m) => `数组越界：下标 ${m[1]} 超出了 ${m[2]}，下标从 0 开始`], [/^array index (-?\d+) is (?:before|past)/, (m) => `数组越界：下标 ${m[1]} 超出了范围`],
  [/^array type '.*' is not assignable/, "数组不能直接用 = 赋值。字符串用 strcpy(目标, 来源)"], [/^cannot assign to variable '(\w+)' with const/, (m) => `「${m[1]}」是 const，不能再改`],
  [/^expression is not assignable/, "= 左边必须是一个变量，不能是算式或者数"], [/^invalid operands to binary expression \('([^']+)'.*?and '([^']+)'/, (m) => `「${m[1]}」和「${m[2]}」之间不能这样运算`],
  [/^incompatible (?:integer to pointer|pointer to integer|pointer types)/, "指针和值弄混了：检查是多写还是少写了 * 或 &"], [/^indirection requires pointer operand/, "只有指针前面才能加 * 取值，这里不是指针"],
  [/^member reference type '.*' is (a pointer|not a pointer)/, (m) => m[1] === "a pointer" ? "这是指针，访问成员要用 ->" : "这不是指针，访问成员要用 ."], [/^no member named '(\w+)' in '([^']+)'(?:; did you mean '(\w+)')?/, (m) => `${m[2]} 里没有「${m[1]}」${m[3] ? `，是不是想写「${m[3]}」` : ""}`],
  [/^initializing '.*' with an expression of incompatible type/, "等号两边的类型对不上"], [/^cannot initialize a variable of type '([^']+)' with an? .* of type '([^']+)'/, (m) => `类型对不上：变量是 ${m[1]}，给的值是 ${m[2]}`],
  [/^no matching function for call to '(\w+)'/, (m) => `调用「${m[1]}」时，给的参数和任何一个版本都对不上`], [/^'(\w+)' is a private member of/, (m) => `「${m[1]}」是 private 的，类外面不能直接用`],
  [/^implicit conversion from '([^']+)' to '([^']+)' changes value from (\S+) to (\S+)/, (m) => `${m[3]} 放进 ${m[2]} 会变成 ${m[4]}`], [/^comparison of integers of different signs/, "有符号和无符号整数在比大小（比如 int 和 size()），一般不影响"], [/^overflow in expression; result is (\S+)/, (m) => `溢出：结果太大装不下，会变成 ${m[1].replace(/,/g, "")}`],
  [/^division by zero is undefined|^remainder by zero/, "除数是 0"], [/^all paths through this function will call itself/, "这个函数不管怎样都会再调用自己，永远停不下来"], [/^'?else'? without|^expected expression.*else/, "else 找不到它的 if，中间多半多了分号或者少了大括号"],
  [/^'(break|continue)' statement not in/, (m) => `${m[1]} 只能写在循环${m[1] === "break" ? "或 switch " : ""}里面`], [/^use of undeclared label/, "goto 跳去的标签没有定义"], [/^case value is not a constant/, "case 后面只能写固定的数，不能写变量"], [/^duplicate case value/, "两个 case 写了同一个数"],
  [/^variable-sized object may not be initialized/, "用变量当长度的数组不能直接赋初值，用循环一个个赋"], [/^multi-character character constant/, "单引号里只能放一个字符，字符串要用双引号"], [/^unterminated \/\* comment/, "注释 /* 没有用 */ 结束"], [/^invalid preprocessing directive/, "# 后面的词拼错了，常用的是 #include、#define"],
  [/^undefined symbol: main|^undefined symbol: __main_void|__original_main/, "没有找到 main 函数，检查是不是写成了 mian、Main"], [/^undefined symbol: (.+)/, (m) => /pthread|thread/.test(m[1]) ? "网页里不能开多线程" : `用到了「${m[1]}」，但没有写它的函数体，或者名字拼错了`],
  [/^(?:case|label).*fallthrough|^unannotated fall-through/, "这个 case 没写 break，会接着往下执行"], [/^too many errors/, "错误太多了，先改前面的"],
  // Python
  [/^IndentationError: expected an indented block/, "冒号后面的下一行要缩进（Tab 或 4 个空格）"], [/^IndentationError: unexpected indent/, "这一行多缩进了，和上一行对齐"], [/^(IndentationError|TabError)/, "缩进不对：同一块代码要对齐，Tab 和空格别混用"],
  [/^SyntaxError: invalid character '(.)'/, (m) => `混进了中文符号「${m[1]}」，换成英文半角的`], [/^SyntaxError: expected ':'/, "if / for / while / def 这一行末尾要有冒号"], [/^SyntaxError: '(.)' was never closed/, (m) => `「${m[1]}」没有配对的另一半`], [/^SyntaxError: unterminated string/, "字符串的引号没写完"],
  [/^SyntaxError: Missing parentheses in call to 'print'/, "print 要加括号：print(\"…\")"], [/^SyntaxError: .*Maybe you meant '=='/, "判断相等要写 ==，一个 = 是赋值"], [/^SyntaxError/, "这一行写法不对：检查括号、引号、冒号有没有配对，是不是英文半角"],
  [/^NameError: name '(\w+)' is not defined(?:\. Did you mean: '(\w+)')?/, (m) => `「${m[1]}」没有定义${m[2] ? `，是不是想写「${m[2]}」` : "：拼错了，或者还没赋值；如果是文字要加引号"}`],
  [/^TypeError: can only concatenate str \(not "(\w+)"\)/, (m) => `文字不能和 ${m[1]} 直接用 + 拼：先 str(…) 转成文字，或者用 f"…{变量}…"`], [/^TypeError: unsupported operand type\(s\) for (\S+): '(\w+)' and '(\w+)'/, (m) => `${m[2]} 和 ${m[3]} 不能做 ${m[1]} 运算。input() 拿到的是文字，要用 int(input()) 转成数`], [/^TypeError: '(\S+)' not supported between instances of '(\w+)' and '(\w+)'/, (m) => `${m[2]} 和 ${m[3]} 不能比大小。input() 拿到的是文字，要用 int(input()) 转成数`],
  [/^TypeError: '(\w+)' object is not callable/, (m) => `${m[1]} 不能加括号当函数用，多半是变量名和函数重名了`], [/^ValueError: invalid literal for int\(\) with base 10: '(.*)'/, (m) => `「${m[1]}」转不成整数。一行里有好几个数时用 map(int, input().split())`], [/^ValueError: (not enough|too many) values to unpack/, "等号左边变量的个数和右边值的个数不一样"],
  [/^IndexError/, "下标越界：下标从 0 开始，最大是长度减 1"], [/^ZeroDivisionError/, "除数是 0，先判断一下"], [/^KeyError: (.*)/, (m) => `字典里没有 ${m[1]} 这个键，先用 in 判断`], [/^AttributeError: '(\w+)' object has no attribute '(\w+)'/, (m) => `${m[1]} 没有「${m[2]}」这个方法，检查拼写`],
  [/^ModuleNotFoundError: No module named '([\w.]+)'/, (m) => `没有「${m[1]}」这个库。网页里只有 Python 自带的标准库`], [/^RecursionError/, "递归太深了，检查有没有停下来的条件"], [/^EOFError/, "程序还要输入，但输入已经结束了"], [/^FileNotFoundError/, "没有这个文件"], [/^KeyboardInterrupt/, "已停止"],
];
const HEAD = { printf: "stdio.h", scanf: "stdio.h", puts: "stdio.h", getchar: "stdio.h", putchar: "stdio.h", fgets: "stdio.h", sprintf: "stdio.h", fopen: "stdio.h", sqrt: "math.h", pow: "math.h", fabs: "math.h", sin: "math.h", cos: "math.h", floor: "math.h", ceil: "math.h", log: "math.h", exp: "math.h", strlen: "string.h", strcpy: "string.h", strcmp: "string.h", strcat: "string.h", strstr: "string.h", strchr: "string.h", memset: "string.h", memcpy: "string.h", malloc: "stdlib.h", calloc: "stdlib.h", realloc: "stdlib.h", free: "stdlib.h", rand: "stdlib.h", srand: "stdlib.h", abs: "stdlib.h", atoi: "stdlib.h", exit: "stdlib.h", qsort: "stdlib.h", system: "stdlib.h", time: "time.h", clock: "time.h", isdigit: "ctype.h", isalpha: "ctype.h", toupper: "ctype.h", tolower: "ctype.h", isspace: "ctype.h", islower: "ctype.h", isupper: "ctype.h", getch: "conio.h", kbhit: "conio.h", Sleep: "windows.h" };
export function explain(msg) { msg = msg.replace(/ \[-W[\w-=+,]+\]$/, ""); for (const [re, h] of R) { const m = msg.match(re); if (m) return typeof h === "function" ? h(m) : h; } return ""; }

// 列号：clang 按字节数，编辑器按字符数
const colOf = (line, b) => { if (!line) return b; let n = 0, i = 0; const te = new TextEncoder(); for (const c of line) { if (n >= b - 1) break; n += te.encode(c).length; i += c.length; } return i + 1; };
export function parseCC(text, code) {
  const out = [], lines = code.split("\n"); let last = null, inc = null;
  for (const l of text.split("\n")) {
    let m = l.match(/^(.*?):(\d+):(\d+): (fatal error|error|warning|note): (.*)$/);
    if (m) {
      if (m[4] === "note") { if (last && !last.fix && /^main\.c/.test(m[1])) last.noteAt = +m[2]; continue; }
      const mine = /^(main\.c(pp)?|\/main\.c(pp)?)$/.test(m[1]);
      if (!mine) { inc = { severity: m[4] === "warning" ? "warning" : "error", message: m[5], line: 0, col: 0 }; if (inc.severity === "error") { const at = text.match(/main\.cpp:(\d+):(\d+): note: in instantiation/) || text.match(/from main\.c(?:pp)?:(\d+)/); if (at) inc.line = +at[1]; inc.hint = explain(m[5]); out.push(inc); } last = null; continue; }
      last = { line: +m[2], col: colOf(lines[m[2] - 1], +m[3]), severity: m[4] === "warning" ? "warning" : "error", message: m[5], hint: explain(m[5]) };
      if (out.some((x) => x.line === last.line && x.message === last.message)) continue;
      out.push(last); continue;
    }
    m = l.match(/^fix-it:"(.*)":\{(\d+):(\d+)-(\d+):(\d+)\}:"(.*)"$/);
    if (m && last && !last.fix) { last.fix = { l1: +m[2], c1: colOf(lines[m[2] - 1], +m[3]), l2: +m[4], c2: colOf(lines[m[4] - 1], +m[5]), text: m[6].replace(/\\"/g, '"').replace(/\\\\/g, "\\").replace(/\\n/g, "\n") }; continue; }
    m = l.match(/wasm-ld: error: .*?(undefined symbol: .*|duplicate symbol: .*)$/);
    if (m && !out.some((x) => x.message === m[1])) out.push({ line: 0, col: 0, severity: "error", message: m[1], hint: explain(m[1]) });
  }
  // scanf 忘了 &：直接给出改法；同一行「没初始化」的提醒是它带出来的，不重复说
  for (const d of out) if (/^scanf 要的是变量的地址/.test(d.hint || "") && d.line) { d.fix = { l1: d.line, c1: d.col, l2: d.line, c2: d.col, text: "&" }; for (const x of out) if (x.line === d.line && /uninitialized/.test(x.message)) x.skip = true; }
  return out.filter((x) => !x.skip);
}
export function parsePy(text) {
  const ls = text.trimEnd().split("\n"); let line = 0, col = 0;
  for (let i = 0; i < ls.length; i++) { const m = ls[i].match(/^\s*File "main\.py", line (\d+)/); if (m) { line = +m[1]; const c = ls.slice(i + 1, i + 4).find((x) => /^\s+[~^]+\s*$/.test(x)); col = 0; void c; } }
  const last = ls[ls.length - 1] || ""; if (!/^[\w.]*(Error|Exception|Interrupt|Warning|Exit|Iteration)\b/.test(last)) return [];
  return [{ line, col, severity: "error", message: last, hint: explain(last) }];
}
// 用了标准库的东西却没写 #include：这里能编过，换个编译器可能报错，提醒一下
const NEEDS = [["sort", "algorithm"], ["reverse", "algorithm"], ["max_element", "algorithm"], ["vector", "vector"], ["map", "map"], ["set", "set"], ["queue", "queue"], ["stack", "stack"], ["unordered_map", "unordered_map"], ["setw", "iomanip"], ["setprecision", "iomanip"], ["stringstream", "sstream"], ["accumulate", "numeric"], ["sqrt", "cmath"], ["pow", "cmath"], ["printf", "cstdio"], ["strlen", "cstring"], ["string", "string"]];
const ALT = { cmath: /math\.h/, cstdio: /stdio\.h|iostream/, cstring: /string\.h/, string: /iostream/, queue: /priority/ };
export function missingIncludes(code) {
  if (/bits\/stdc\+\+\.h/.test(code)) return [];
  const c = code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"/g, (s) => s.replace(/[^\n]/g, " ")), inc = [...code.matchAll(/#\s*include\s*<([^>]+)>/g)].map((m) => m[1]).join(" "), out = [];
  for (const [w, h] of NEEDS) { if (new RegExp(`(^|\\s)${h}(\\s|$)`).test(inc) || (ALT[h] && ALT[h].test(inc)) || out.some((x) => x.h === h)) continue; const m = new RegExp(`(?:std::|(?<![\\w.>:]))${w}\\s*[<(]`).exec(c); if (m && (w === "string" ? false : true)) out.push({ h, w, line: c.slice(0, m.index).split("\n").length }); }
  return out.map((x) => ({ line: x.line, col: 0, severity: "warning", message: `missing #include <${x.h}>`, hint: `用了 ${x.w}，但没写 #include <${x.h}>。这里能运行，换个编译器可能报错`, include: x.h }));
}
