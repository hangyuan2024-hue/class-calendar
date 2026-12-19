// 重新编一份带异常的 libc++ / libc++abi / libunwind（原来那份关掉了 try/catch）
import {runClang,runLLVM} from '/tmp/clab/app/node_modules/@yowasp/clang/gen/bundle.js'
import fs from 'fs';import path from 'path'
const L='/tmp/clab/llvm';const dec=new TextDecoder()
const tree=(d,f)=>{const o={};for(const n of fs.readdirSync(d)){const q=path.join(d,n);if(fs.statSync(q).isDirectory())o[n]=tree(q,f);else if(f(n))o[n]=new Uint8Array(fs.readFileSync(q))}return o}
const all=()=>true
const F={cxx:{src:tree(L+'/libcxx/src',all)},abi:{src:tree(L+'/libcxxabi/src',all),include:tree(L+'/libcxxabi/include',all)},unw:{src:tree(L+'/libunwind/src',all),include:tree(L+'/libunwind/include',all)},libc:{shared:tree(L+'/libc/shared',all),src:tree(L+'/libc/src',n=>n.endsWith('.h')),hdr:tree(L+'/libc/hdr',all),include:tree(L+'/libc/include',n=>n.endsWith('.h'))}}
const base='algorithm any bind call_once charconv chrono error_category exception expected filesystem/filesystem_clock filesystem/filesystem_error filesystem/path functional hash memory memory_resource new_handler new_helpers optional print random_shuffle ryu/d2fixed ryu/d2s ryu/f2s stdexcept string system_error typeinfo valarray variant vector verbose_abort atomic barrier condition_variable condition_variable_destructor future mutex mutex_destructor shared_mutex thread random ios ios.instantiations iostream locale ostream regex strstream fstream filesystem/directory_entry filesystem/directory_iterator filesystem/operations'.split(' ')
const abi='cxa_aux_runtime cxa_default_handlers cxa_demangle cxa_exception_storage cxa_guard cxa_handlers cxa_vector cxa_virtual stdlib_exception stdlib_stdexcept stdlib_typeinfo abort_message fallback_malloc private_typeinfo cxa_exception cxa_personality stdlib_new_delete'.split(' ')
const O=['-Oz','-fwasm-exceptions','-ffunction-sections','-fdata-sections','-w','-DNDEBUG']
const X=['-nostdinc++','-isystem','/usr/include/wasm32-wasip1/c++/v1','-isystem','/usr/include/c++/v1']
const jobs=[...base.map(n=>['cxx',n,['clang++','-std=c++23',...O,'-D_LIBCPP_BUILDING_LIBRARY','-DLIBCXX_BUILDING_LIBCXXABI','-D_LIBCPP_REMOVE_TRANSITIVE_INCLUDES','-DLIBC_NAMESPACE=__llvm_libc_common_utils','-Iabi/include','-Icxx/src','-Ilibc',`cxx/src/${n}.cpp`]]),
 ...abi.map(n=>['abi',n,['clang++','-std=c++23',...O,'-D_LIBCXXABI_BUILDING_LIBRARY','-D_LIBCPP_BUILDING_LIBRARY','-DHAVE___CXA_THREAD_ATEXIT_IMPL=0','-fstrict-aliasing','-Iabi/include','-Iabi/src','-Icxx/src','-Iunw/include',`abi/src/${n}.cpp`]]),
 ['unw','Unwind-wasm',['clang','-std=c17',...O,'-D_LIBUNWIND_HIDE_SYMBOLS','-Iunw/include','-Iunw/src','unw/src/Unwind-wasm.c']]]
const objs={cxx:{},abi:{},unw:{}}
for(const [k,n,a] of jobs){const sf=`objs/${k}_${n.replace(/[\/.]/g,'_')}.o`;if(fs.existsSync(sf)){objs[k][n.replace(/[\/.]/g,'_')+'.o']=new Uint8Array(fs.readFileSync(sf));continue}let err='';try{const r=await runClang([...a,'-c','-o','o.o'],F,{stdout:()=>{},stderr:b=>{if(b)err+=dec.decode(b)},fetchProgress:()=>{}});objs[k][n.replace(/[\/.]/g,'_')+'.o']=r['o.o'];fs.writeFileSync(sf,r['o.o'])}catch(e){console.log('✗',k,n,err.slice(0,700)||e.message)}}
fs.mkdirSync('out',{recursive:true})
for(const [k,f] of [['cxx','libc++.a'],['abi','libc++abi.a'],['unw','libunwind.a']]){const o=objs[k];const r=await runLLVM(['ar','rcs',f,...Object.keys(o)],o,{stdout:()=>{},stderr:b=>b&&process.stderr.write(b),fetchProgress:()=>{}});fs.writeFileSync('out/'+f,r[f]);console.log(f,Object.keys(o).length,r[f].length)}
