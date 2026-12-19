/* 捞捞编程网页版：检查模式的小运行库。真出错时把「哪一行、哪种错」告诉网页。 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
__attribute__((import_module("laolao"), import_name("ub"))) void host_ub(int line, int col, const char *msg, int len, int fatal);
typedef struct { const char *file; uint32_t line, col; } Loc;
typedef struct { uint16_t kind, info; char name[]; } Ty;
typedef uintptr_t V;
static void say(Loc *l, int fatal, const char *m) { host_ub((int)l->line, (int)l->col, m, (int)strlen(m), fatal); }
static int bits(Ty *t) { return 1 << (t->info >> 1); }
static long long sval(Ty *t, V v) {
  if (t->kind != 0) return 0;
  int b = bits(t);
  if (b > 32) return *(long long *)v;
  if (t->info & 1) return (long long)((int32_t)(v << (32 - b)) >> (32 - b));
  return b == 32 ? (long long)(uint32_t)v : (long long)(v & ((1u << b) - 1));
}
static const char *tn(Ty *t, char *o, int n) { /* 去掉 clang 给的引号 */
  int j = 0; for (const char *p = t->name; *p && j < n - 1; p++) if (*p != '\'') o[j++] = *p; o[j] = 0; return o; }
static char B[512], T1[128], T2[128];
#define BOTH(name, args, call) void __ubsan_handle_##name args { call; } void __ubsan_handle_##name##_abort args { call; abort(); }
typedef struct { Loc l; Ty *t; } Over;
static void over(Over *d, V a, V b, char op) {
  if (!(d->t->info & 1)) return;
  if (bits(d->t) > 64) snprintf(B, sizeof B, "算出来的数太大，%s 装不下", tn(d->t, T1, sizeof T1));
  else snprintf(B, sizeof B, "溢出：%lld %c %lld 的结果 %s 装不下", sval(d->t, a), op, sval(d->t, b), tn(d->t, T1, sizeof T1));
  say(&d->l, 0, B);
}
BOTH(add_overflow, (Over *d, V a, V b), over(d, a, b, '+'))
BOTH(sub_overflow, (Over *d, V a, V b), over(d, a, b, '-'))
BOTH(mul_overflow, (Over *d, V a, V b), over(d, a, b, '*'))
static void neg(Over *d, V a) { snprintf(B, sizeof B, "溢出：-(%lld) 的结果 %s 装不下", sval(d->t, a), tn(d->t, T1, sizeof T1)); say(&d->l, 0, B); }
BOTH(negate_overflow, (Over *d, V a), neg(d, a))
static void divr(Over *d, V a, V b) { int z = d->t->kind == 0 && sval(d->t, b) == 0;
  snprintf(B, sizeof B, z ? "除以 0：%lld 不能除以 0" : "溢出：%lld 除以 -1 的结果装不下", sval(d->t, a)); say(&d->l, 1, B); abort(); }
BOTH(divrem_overflow, (Over *d, V a, V b), divr(d, a, b))
typedef struct { Loc l; Ty *a, *b; } Two;
static void shl(Two *d, V a, V b) { long long s = sval(d->b, b);
  if (s < 0 || s >= bits(d->a)) snprintf(B, sizeof B, "移位太多：%s 只有 %d 位，移了 %lld 位", tn(d->a, T1, sizeof T1), bits(d->a), s);
  else snprintf(B, sizeof B, "左移溢出：%lld << %lld 的结果 %s 装不下", sval(d->a, a), s, tn(d->a, T1, sizeof T1));
  say(&d->l, 0, B); }
BOTH(shift_out_of_bounds, (Two *d, V a, V b), shl(d, a, b))
static void oob(Two *d, V i) { snprintf(B, sizeof B, "数组越界：下标 %lld 超出了 %s 的范围（下标从 0 开始）", sval(d->b, i), tn(d->a, T1, sizeof T1)); say(&d->l, 1, B); abort(); }
BOTH(out_of_bounds, (Two *d, V i), oob(d, i))
typedef struct { Loc l; Ty *t; uint8_t align, kind; } Mis;
static void mis(Mis *d, V p) {
  static const char *K[] = {"读取", "写入", "绑定引用", "访问成员", "调用成员函数", "调用构造函数", "转换", "转换", "转换", "转换", "转换"};
  const char *k = d->kind < 11 ? K[d->kind] : "使用";
  if (!p) { snprintf(B, sizeof B, "空指针：指针是 NULL（没有指向任何东西），却要通过它%s %s", k, tn(d->t, T1, sizeof T1)); say(&d->l, 1, B); abort(); }
  if (d->align && (p & ((1u << d->align) - 1))) { snprintf(B, sizeof B, "野指针：地址 0x%lx 不是 %s 该放的位置，指针多半没初始化或者算错了", (unsigned long)p, tn(d->t, T1, sizeof T1)); say(&d->l, 0, B); return; }
  snprintf(B, sizeof B, "越界访问：这个地址放不下一个 %s", tn(d->t, T1, sizeof T1)); say(&d->l, 1, B); abort(); }
BOTH(type_mismatch_v1, (Mis *d, V p), mis(d, p))
typedef struct { Loc l; } Only;
void __ubsan_handle_builtin_unreachable(Only *d) { say(&d->l, 1, "走到了不该走到的地方"); abort(); }
void __ubsan_handle_missing_return(Only *d) { say(&d->l, 1, "这个函数应该返回一个值，但走到末尾也没有 return"); abort(); }
static void vla(Over *d, V n) { snprintf(B, sizeof B, "数组长度是 %lld，必须大于 0", sval(d->t, n)); say(&d->l, 1, B); abort(); }
BOTH(vla_bound_not_positive, (Over *d, V n), vla(d, n))
static void fc(Two *d, V v) { (void)v; snprintf(B, sizeof B, "小数太大（或不是数），转成 %s 装不下", tn(d->b, T1, sizeof T1)); say(&d->l, 0, B); }
BOTH(float_cast_overflow, (Two *d, V v), fc(d, v))
static void liv(Over *d, V v) { snprintf(B, sizeof B, "读到了不合理的值 %lld（类型是 %s），变量多半没初始化", sval(d->t, v), tn(d->t, T1, sizeof T1)); say(&d->l, 0, B); }
BOTH(load_invalid_value, (Over *d, V v), liv(d, v))
static void po(Only *d, V a, V b) { if (!a) { say(&d->l, 1, "空指针：对 NULL 指针做了加减或者取下标"); abort(); } (void)b; say(&d->l, 0, "指针加减以后跑到内存外面去了"); }
BOTH(pointer_overflow, (Only *d, V a, V b), po(d, a, b))
static void nn(Only *d) { say(&d->l, 1, "把空指针 NULL 传给了不接受空指针的函数"); abort(); }
BOTH(nonnull_arg, (Only *d), nn(d))
BOTH(nullability_arg, (Only *d), nn(d))
static void ib(Only *d) { say(&d->l, 0, "传给内建函数的参数是 0，结果没有定义"); }
BOTH(invalid_builtin, (Only *d), ib(d))

/* 动态内存：前后各放一段记号，free 时和程序结束时检查 */
void *__real_malloc(size_t); void __real_free(void *);
#define PAD 16
#define LIVE 0x4c414f31u
#define DEAD 0x44454144u
typedef struct Blk { uint32_t magic, size; struct Blk *prev, *next; uint32_t user; void *base; uint32_t pad[2]; } Blk;
static Blk head = {0, 0, &head, &head, 0, 0, {0}};
static int user_call;
static Loc none = {0, 0, 0};
static void chk(Blk *b, const char *when) { unsigned char *e = (unsigned char *)(b + 1) + b->size;
  for (int i = 0; i < PAD; i++) if (e[i] != 0xFD) { snprintf(B, sizeof B, "堆内存越界：malloc 了 %u 字节，却写到了第 %u 字节以后（%s时发现）", (unsigned)b->size, (unsigned)(b->size + i), when); say(&none, 0, B); memset(e, 0xFD, PAD); return; } }
static void *mk(void *base, size_t al, size_t n) {
  if (!base) { user_call = 0; return 0; }
  Blk *b = (Blk *)((((V)base + sizeof(Blk) + al - 1) & ~(V)(al - 1))) - 1; b->base = base;
  b->magic = LIVE; b->user = user_call; user_call = 0; b->size = (uint32_t)n; b->next = head.next; b->prev = &head; head.next->prev = b; head.next = b;
  memset(b + 1, 0xCD, n); memset((char *)(b + 1) + n, 0xFD, PAD); return b + 1; }
void *__wrap_malloc(size_t n) {
  if (n > 0x7fffff00u) { user_call = 0; return 0; }
  return mk(__real_malloc(sizeof(Blk) + n + PAD), 16, n); }
void *__wrap_aligned_alloc(size_t al, size_t n) { if (al < 16) al = 16; if (n > 0x7ff00000u || al > 1u << 20) return 0; return mk(__real_malloc(sizeof(Blk) + n + PAD + al), al, n); }
void *__wrap_memalign(size_t al, size_t n) { return __wrap_aligned_alloc(al, n); }
int __wrap_posix_memalign(void **o, size_t al, size_t n) { void *p = __wrap_aligned_alloc(al, n); if (!p) return 48; *o = p; return 0; }

void __wrap_free(void *p) {
  if (!p) return;
  Blk *b = (Blk *)p - 1;
  if (((V)p & 7) || (V)p < 4096 || b->magic != LIVE) { say(&none, 1, ((V)p & 7) == 0 && (V)p >= 4096 && b->magic == DEAD ? "重复释放：同一块内存 free 了两次" : "free 的地址不是 malloc 得到的"); abort(); }
  chk(b, "释放"); b->magic = DEAD; b->prev->next = b->next; b->next->prev = b->prev; memset(p, 0xDD, b->size); __real_free(b->base); }
void *__wrap_calloc(size_t a, size_t c) { if (c && a > 0x7fffffffu / c) return 0; void *p = __wrap_malloc(a * c); if (p) memset(p, 0, a * c); return p; }
void *__wrap_realloc(void *p, size_t n) {
  if (!p) return __wrap_malloc(n);
  Blk *b = (Blk *)p - 1; void *q = __wrap_malloc(n); if (!q) return 0;
  if (b->magic == LIVE) memcpy(q, p, b->size < n ? b->size : n); __wrap_free(p); return q; }
__attribute__((export_name("laolao_heap"))) int laolao_heap(void) { int n = 0; for (Blk *b = head.next; b != &head; b = b->next) { chk(b, "程序结束"); n += b->user; } return n; }

/* 你自己写的 malloc / calloc / realloc（和标准库内部的区分开，只数你自己没释放的） */
void *laolao_malloc(size_t n) { user_call = 1; return __wrap_malloc(n); }
void *laolao_calloc(size_t a, size_t b) { user_call = 1; void *p = __wrap_calloc(a, b); user_call = 0; return p; }
void *laolao_realloc(void *p, size_t n) { user_call = 1; void *q = __wrap_realloc(p, n); user_call = 0; return q; }
