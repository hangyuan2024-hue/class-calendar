import {runClang} from '/tmp/clab/dev/bundle.js'
import {ccArgs} from './dev/flags.js'
import fs from 'fs'
const a=ccArgs({lang:'cpp',check:true}).args.filter(x=>!/^(-l|-Wl|\/usr|main\.cpp|-o$|main\.wasm)/.test(x));let e=''
try{const r=await runClang([...a,'-x','c++-header','/usr/include/laolao/std.hpp','-o','std.pch','-Xclang','-fno-pch-timestamp'],{},{stderr:b=>b&&(e+=new TextDecoder().decode(b)),fetchProgress:()=>{}});fs.writeFileSync('std.pch',r['std.pch']);console.log('pch',r['std.pch'].length)}catch(x){console.log(e)}
