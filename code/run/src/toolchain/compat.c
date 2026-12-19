/* 教材里常见、但 WASI 没有的几样：system("pause") / system("cls")、conio.h、Sleep，还有读输入前先把提示语显示出来 */
#include <stdio.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
__attribute__((import_module("laolao"), import_name("key"))) int host_key(int wait);
__attribute__((export_name("laolao_flush"))) void laolao_flush(void) { fflush(0); }
int getch(void) { fflush(stdout); return host_key(1); }
int _getch(void) { return getch(); }
int getche(void) { int c = getch(); putchar(c); fflush(stdout); return c; }
int _getche(void) { return getche(); }
int kbhit(void) { fflush(stdout); return host_key(0); }
int _kbhit(void) { return kbhit(); }
int system(const char *c) {
  if (!c) return 1;
  while (*c == ' ') c++;
  fflush(stdout);
  if (!strncasecmp(c, "pause", 5)) { fputs("请按任意键继续. . . ", stdout); fflush(stdout); host_key(1); putchar('\n'); return 0; }
  if (!strncasecmp(c, "cls", 3) || !strncasecmp(c, "clear", 5)) { fputs("\033[2J\033[H", stdout); fflush(stdout); return 0; }
  if (!strncasecmp(c, "chcp", 4) || !strncasecmp(c, "color", 5) || !strncasecmp(c, "title", 5)) return 0;
  fprintf(stderr, "网页里不能执行系统命令：%s\n", c); return 1; }
void Sleep(unsigned long ms) { fflush(stdout); usleep((useconds_t)ms * 1000); }
