# 生成 zh-words.txt：词 词频 拼音（和训练时同一套标音），再叠上手工改正
import jieba,re,sys,os
from pypinyin import Style,lazy_pinyin
jieba.setLogLevel(60);jieba.initialize()
tok=set(l.rstrip('\n').rsplit('\t' if '\t' in l else ' ',1)[0] for l in open(sys.argv[1]))
F={w:f for w,f in jieba.dt.FREQ.items() if f and re.fullmatch('[一-鿿]{1,8}',w)}
from pypinyin import load_phrases_dict,load_single_dict
from pypinyin.contrib.tone_convert import to_tone
py=lambda w:lazy_pinyin([w],style=Style.TONE3,tone_sandhi=True)
fix={}
if os.path.exists('fix.txt'):
    for l in open('fix.txt'):
        a=l.split('#')[0].split()
        if len(a)>1: fix[a[0]]=a[1:]
load_single_dict({ord(w):to_tone(p[0]) for w,p in fix.items() if len(w)==1 and w in "长似冠佛颇勒肖燕只"})
load_phrases_dict({w:[[to_tone(x)] for x in p] for w,p in fix.items() if len(w)>1})
plain={c:py(c)[0] for c in (chr(i) for i in range(0x4e00,0xa000))}
import warnings;warnings.filterwarnings('ignore')
import jieba.posseg as PS
PS.dt.initialize();TG=PS.dt.word_tag_tab
def fl(w):
    t=TG.get(w,'')
    return 'n' if t[:1] in 'nst' and t else 'v' if t[:1] in ('v','p','c','d','a') else ''
for c in plain:
    if c in fix: plain[c]=fix[c][0]
SUB=[(a[0],a[1:]) for a in (l.split() for l in open('sub.txt')) if len(a)>1]
from pypinyin_dict.phrase_pinyin_data import cc_cedict
from pypinyin.contrib.tone_convert import to_tone3
CE={w:[re.sub('[05]$','',to_tone3(x[0]).replace('ü','v')) for x in p] for w,p in cc_cedict.phrases_dict.items()}
from pypinyin_dict.phrase_pinyin_data import zdic_cibs
from pypinyin.phrases_dict import phrases_dict as PD
PD=set(PD);ZD={w:[re.sub('[05]$','',to_tone3(x[0]).replace('ü','v')) for x in p] for w,p in zdic_cibs.phrases_dict.items()}
KEEP=set('谁框载血曝熟薄核暂室跌法雌拙亚')   # 两种念法都有人念：照训练时的
def right(w,p):
    if w in fix: return p
    p=list(p)
    b=CE.get(w); z=ZD.get(w)
    if w in PD and (not z or not b or len(z)!=len(b) or any(re.sub('[0-9]','',x)!=re.sub('[0-9]','',y) or x[-1:]!=y[-1:] for x,y in zip(z,b))): b=None
    if b and len(b)==len(p):
        for i,c in enumerate(w):
            x,y=p[i],b[i]
            if c in '一不' or c in KEEP or x==y: continue
            X,Y=re.sub('[0-9]','',x),re.sub('[0-9]','',y)
            if X==Y and (x==X or y==Y): continue           # 只是轻声不轻声：照训练时的
            if X==Y and x[-1]=='2' and y[-1]=='3': continue # 变调
            if c in '儿': continue
            p[i]=y
    for k,q in SUB:
        i=w.find(k)
        while i>=0:
            for j,y in enumerate(q):
                if re.sub('3$','2',y)!=p[i+j]: p[i+j]=y
            i=w.find(k,i+1)
    m=re.fullmatch('([成作视评列名变身沦尤最大颇略广何做合所称之更极甚稍较深]+)为',w)
    if m: p[-1]='wei2'
    for i in range(len(p)-1):
        if p[i][-1:]=='3' and p[i+1][-1:]=='3': p[i]=p[i][:-1]+'2'
    return p
out=[];miss=0
for w in set(F)|set(fix)|set(c for c in plain if plain[c]!=c):
    f=F.get(w,0)
    if re.fullmatch('[一二三四五六七八九十百千万两几半每这那哪]+[只行]',w): continue
    p=fix[w] if len(w)==1 and w in fix else right(w,py(w))
    if len(p)!=len(w) or any(x not in tok for x in p): miss+=1;continue
    if w in fix: f=max(f,int(F.get(w,0)) or 60)
    elif len(w)>1 and f<5 and p==[plain[c] for c in w]: continue   # 少见、逐字念也一样的不收
    out.append((w,f or 1,p,[plain[c] for c in w]==p))
out.sort(key=lambda x:(len(x[0]),x[0]))
with open('zh-words.txt','w') as o:
    for w,f,p,same in out:
        o.write(f"{w} {f}{fl(w) if f>20 else chr(0)[:0]}"+("" if same and len(w)>1 else " "+" ".join(p))+"\n")
print('词',len(out),'丢',miss,os.path.getsize('zh-words.txt')//1024,'K')
