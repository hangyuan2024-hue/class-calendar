// 没有接住的异常：和 GCC 一样说清楚是什么异常，再中止
#include <cstdio>
#include <cstdlib>
#include <cxxabi.h>
#include <exception>
#include <typeinfo>
extern "C" void _start(void);
extern "C" __attribute__((export_name("laolao_start"))) void laolao_start(void) {
  try { _start(); }
  catch (const std::exception &e) { fflush(stdout); int st = 0; char *n = abi::__cxa_demangle(typeid(e).name(), nullptr, nullptr, &st);
    fprintf(stderr, "terminate called after throwing an instance of '%s'\n  what():  %s\n", st == 0 && n ? n : typeid(e).name(), e.what()); fflush(stderr); abort(); }
  catch (...) { fflush(stdout); std::type_info *t = abi::__cxa_current_exception_type(); int st = -1; char *n = t ? abi::__cxa_demangle(t->name(), nullptr, nullptr, &st) : nullptr;
    fprintf(stderr, "terminate called after throwing an instance of '%s'\n", st == 0 && n ? n : "?"); fflush(stderr); abort(); }
}
