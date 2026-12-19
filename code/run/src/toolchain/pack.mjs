// 挑出网页版用得到的头文件和库，打成一个包
import {runClang,runLLVM} from '/tmp/clab/app/node_modules/@yowasp/clang/gen/bundle.js'
import fs from 'fs';import path from 'path';import {execSync} from 'child_process'
const S='/tmp/clab/sys';fs.rmSync(S,{recursive:true,force:true});fs.mkdirSync(S,{recursive:true})
const R='/tmp/res';const cp=(a,b)=>{fs.mkdirSync(path.dirname(S+'/'+b),{recursive:true});fs.cpSync(R+'/'+a,S+'/'+b,{recursive:true})}
cp('include/c++/v1','include/c++/v1');cp('include/wasm32-wasip1','include/wasm32-wasip1')
for(const d of ['__cxx03','experimental','__pstl']) if(d!=='__pstl') fs.rmSync(S+'/include/c++/v1/'+d,{recursive:true,force:true})
for(const f of 'stddef.h stdarg.h stdbool.h stdint.h float.h limits.h iso646.h stdalign.h stdnoreturn.h stdatomic.h stdckdint.h stdcountof.h tgmath.h inttypes.h wasm_simd128.h varargs.h unwind.h'.split(' ')) if(fs.existsSync(R+'/include/'+f)) cp('include/'+f,'include/'+f)
for(const f of fs.readdirSync(R+'/include')) if(/^__(stddef|stdarg|float)/.test(f)) cp('include/'+f,'include/'+f)
for(const f of 'crt1-command.o crt1.o libc.a libm.a libsetjmp.a libdl.a librt.a libpthread.a libwasi-emulated-signal.a libwasi-emulated-process-clocks.a libwasi-emulated-mman.a libwasi-emulated-getpid.a libc-printscan-long-double.a'.split(' ')) cp('lib/wasm32-wasip1/'+f,'lib/wasm32-wasip1/'+f)
cp('lib/wasm32-unknown-wasip1/libclang_rt.builtins.a','lib/wasm32-unknown-wasip1/libclang_rt.builtins.a')
for(const f of ['libc++.a','libc++abi.a','libunwind.a']) fs.copyFileSync('/tmp/clab/out/'+f,S+'/lib/wasm32-wasip1/'+f)
const W=(f,s)=>{fs.mkdirSync(path.dirname(S+'/'+f),{recursive:true});fs.writeFileSync(S+'/'+f,s)}
for(const f of execSync(`grep -rl '_LIBCPP_ASSERTION_SEMANTIC_DEFAULT 2' ${S}/include`).toString().trim().split('\n'))fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace('_LIBCPP_ASSERTION_SEMANTIC_DEFAULT 2','_LIBCPP_ASSERTION_SEMANTIC_DEFAULT (1 << 5)'))
W('include/wasm32-wasip1/conio.h',`#ifndef _LAOLAO_CONIO_H
#define _LAOLAO_CONIO_H
#ifdef __cplusplus
extern "C" {
#endif
int getch(void); int _getch(void); int getche(void); int _getche(void); int kbhit(void); int _kbhit(void);
#ifdef __cplusplus
}
#endif
#endif
`)
W('include/laolao/std.hpp',`${'algorithm bitset cctype climits cmath cstdio cstdlib cstring ctime deque functional iomanip iostream list map memory numeric queue random set sstream stack stdexcept string tuple unordered_map unordered_set utility vector'.split(' ').map(h=>'#include <'+h+'>').join('\n')}\n`)
W('include/wasm32-wasip1/windows.h',`#ifndef _LAOLAO_WINDOWS_H
#define _LAOLAO_WINDOWS_H
/* 只有教材里最常用的 Sleep；窗口、控制台那些 Windows 专用的功能网页里没有 */
typedef unsigned long DWORD; typedef int BOOL;
#define TRUE 1
#define FALSE 0
#ifdef __cplusplus
extern "C" {
#endif
void Sleep(DWORD ms);
#ifdef __cplusplus
}
#endif
#endif
`)
const st=S+'/include/wasm32-wasip1/stdlib.h';let s=fs.readFileSync(st,'utf8');console.log('system 声明:',/int system/.test(s));if(!/\n\s*int system/.test(s))s+=`
#ifndef _LAOLAO_SYSTEM
#define _LAOLAO_SYSTEM
#ifdef __cplusplus
extern "C"
#endif
int system(const char *);
#endif
`;fs.writeFileSync(st,s)
const std='algorithm any array atomic barrier bit bitset cassert cctype cerrno cfenv cfloat charconv chrono cinttypes climits clocale cmath codecvt compare complex concepts condition_variable coroutine csetjmp csignal cstdarg cstddef cstdint cstdio cstdlib cstring ctime cwchar cwctype deque exception expected filesystem flat_map flat_set format forward_list fstream functional future initializer_list iomanip ios iosfwd iostream istream iterator latch limits list locale map mdspan memory memory_resource mutex new numbers numeric optional ostream print queue random ranges ratio regex scoped_allocator semaphore set shared_mutex source_location span spanstream sstream stack stdexcept stop_token streambuf string string_view strstream system_error thread tuple type_traits typeindex typeinfo unordered_map unordered_set utility valarray variant vector version'.split(' ')
const skip=new Set(['csignal','csetjmp','strstream','codecvt'])
W('include/c++/v1/bits/stdc++.h','#pragma once\n'+std.filter(h=>!skip.has(h)&&fs.existsSync(S+'/include/c++/v1/'+h)).map(h=>`#include <${h}>`).join('\n')+'\n')
const dec=new TextDecoder();async function obj(src,args){let e='';try{const r=await runClang([src.endsWith('cpp')?'clang++':'clang',...args,'-c',src,'-o','o.o'],{[src]:new Uint8Array(fs.readFileSync('/tmp/clab/'+src))},{stderr:b=>b&&(e+=dec.decode(b)),stdout:()=>{},fetchProgress:()=>{}});if(e)console.log(e);return r['o.o']}catch(x){console.log(e);throw x}}
W('lib/wasm32-wasip1/liblaolao-ub.a',(await runLLVM(['ar','rcs','l.a','rt.o'],{'rt.o':await obj('rt.c',['-O2','-std=c17'])},{fetchProgress:()=>{},stdout:()=>{},stderr:()=>{}}))['l.a'])
W('include/laolao-check.h','#pragma redefine_extname malloc laolao_malloc\n#pragma redefine_extname calloc laolao_calloc\n#pragma redefine_extname realloc laolao_realloc\n')
W('lib/wasm32-wasip1/laolao-start.o',await obj('start.cpp',['-O2','-std=c++20','-fwasm-exceptions']))
W('lib/wasm32-wasip1/laolao-tag.o',await obj('tag.s',[]))
W('lib/wasm32-wasip1/laolao-compat.o',await obj('compat.c',['-O2','-std=gnu17','-D_WASI_EMULATED_GETPID']))
const parts=[];const hd=(n,size,dir)=>{const b=Buffer.alloc(512);if(Buffer.byteLength(n)>99)throw n;b.write(n,0);b.write(dir?'0000755\0':'0000644\0',100);b.write('0000000\0',108);b.write('0000000\0',116);b.write(size.toString(8).padStart(11,'0')+'\0',124);b.write('14000000000\0',136);b.write('        ',148);b.write(dir?'5':'0',156);b.write('ustar\0'+'00',257);let c=0;for(const x of b)c+=x;b.write(c.toString(8).padStart(6,'0')+'\0 ',148);return b}
const walk=d=>{for(const n of fs.readdirSync(S+'/'+d).sort()){const r=d?d+'/'+n:n,st=fs.statSync(S+'/'+r);if(st.isDirectory()){parts.push(hd(r,0,true));walk(r)}else{const b=fs.readFileSync(S+'/'+r);parts.push(hd(r,b.length),b,Buffer.alloc((512-b.length%512)%512))}}};walk('');parts.push(Buffer.alloc(1024));fs.writeFileSync('/tmp/clab/sys.tar',Buffer.concat(parts))
console.log(execSync('ls -la /tmp/clab/sys.tar; du -sh /tmp/clab/sys/* /tmp/clab/sys/include/* /tmp/clab/sys/lib/*').toString())
