// 编译参数。o = { lang: "c"|"cpp", std, check, opt, warn, extra }
//   检查模式（默认）：数组越界、空指针、溢出、野指针、重复 free 会指出是哪一行；没初始化的变量里放「脏」数，和真机器一样是乱的
//   极速模式：-O2，不检查，和参加比赛、交作业时一样快
export const STDS = { c: ["c23", "c17", "c11", "c99", "c89"], cpp: ["c++26", "c++23", "c++20", "c++17", "c++14", "c++11"] };
export const DEF_STD = { c: "c17", cpp: "c++20" };
// 很多教材写 void main()：GCC 给警告但能运行。这里换成同样长的 int main()，行号列号都不变
export function fixMain(code, lang) {
  if (lang !== "c") return { code, voidMain: false };
  const c = code.replace(/(^|[\n;}])(\s*)void(\s+main\s*\()/, (m, a, b, d) => a + b + "int " + d);
  return { code: c, voidMain: c !== code };
}
export function ccArgs(o, usePch) {
  const cpp = o.lang === "cpp", src = cpp ? "main.cpp" : "main.c";
  const a = [cpp ? "clang++" : "clang", src, "-o", "main.wasm", "-std=" + (o.std || DEF_STD[o.lang]).replace(/^c/, "gnu"), o.check ? "-O1" : "-" + (o.opt || "O2"),
    "-fdiagnostics-parseable-fixits"];
  if (o.warn !== false) a.push("-Wall", "-Wextra", "-Wno-unused-parameter", "-Wno-unused-result"); else a.push("-w");
  if (o.voidMain) a.push("-Wno-return-mismatch");
  a.push("-fwasm-exceptions", "-mllvm", "-wasm-enable-sjlj", "-D_WASI_EMULATED_SIGNAL", "-D_WASI_EMULATED_PROCESS_CLOCKS", "-D_WASI_EMULATED_GETPID", "-D_WASI_EMULATED_MMAN");
  if (o.check) a.push("-fsanitize=undefined,float-cast-overflow", "-fno-sanitize=function,vptr,alignment", "-fno-sanitize-recover=bounds,null,return,unreachable,vla-bound", "-ftrivial-auto-var-init=pattern", "-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_EXTENSIVE");
  if (o.check && !cpp) a.push("-include", "/usr/include/laolao-check.h");
  if (usePch) a.push("-include-pch", "std.pch", "-Xclang", "-fno-validate-pch");
  for (const x of String(o.extra || "").trim().split(/\s+/).filter(Boolean)) a.push(x);
  a.push("/usr/lib/wasm32-wasip1/laolao-compat.o", "-lwasi-emulated-signal", "-lwasi-emulated-process-clocks", "-lwasi-emulated-getpid", "-lwasi-emulated-mman", "-lsetjmp", "-lc-printscan-long-double");
  if (cpp) a.push("/usr/lib/wasm32-wasip1/laolao-start.o", "/usr/lib/wasm32-wasip1/laolao-tag.o", "-lunwind");
  if (o.check) a.push("-llaolao-ub", "-Wl,--wrap=malloc,--wrap=free,--wrap=calloc,--wrap=realloc,--wrap=aligned_alloc,--wrap=memalign,--wrap=posix_memalign");
  a.push("-Wl,--export=laolao_flush", "-Wl,-z,stack-size=8388608", "-Wl,--stack-first", "-Wl,--strip-debug");
  return { args: a, src };
}

// 预先读好的常用头文件（C++ 编译从两三秒变成零点几秒）：只对得上默认标准，别的标准照常从头读
export const pchOk = (o) => o.lang === "cpp" && (o.std || DEF_STD.cpp) === DEF_STD.cpp;
