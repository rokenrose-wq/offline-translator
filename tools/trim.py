import json, glob, collections, os, torch
from huggingface_hub import hf_hub_download
OUT='trimmed'; os.makedirs(OUT, exist_ok=True)
X={f:hf_hub_download('Xenova/nllb-200-distilled-600M', f) for f in ['tokenizer.json','tokenizer_config.json','config.json','generation_config.json','special_tokens_map.json']}
t=json.load(open(X['tokenizer.json']))
vocab=t['model']['vocab']; id2tok={i:s for s,i in vocab.items()}
counts=collections.Counter()
for l,c in json.load(open('counts.json')).items():
    for k,v in c.items(): counts[int(k)]+=v
MINF=3
LANGS=['zho_Hans','zho_Hant','tha_Thai','vie_Latn','ind_Latn','tgl_Latn','eng_Latn']
keep={id2tok[i] for i,v in counts.items() if v>=MINF}
keep|={'<s>','<pad>','</s>','<unk>','<mask>'}|set(LANGS)
# 單一字元一律保留（避免出現 <unk>）：只限我們的文字範圍
import unicodedata
def ours(ch):
    o=ord(ch)
    return o<0x250 or 0x1E00<=o<=0x1EFF or 0x0E00<=o<=0x0E7F or 0x3000<=o<=0x303F or 0xFF00<=o<=0xFFEF or 0x2000<=o<=0x206F or (0x4E00<=o<=0x9FFF and counts.get(vocab.get(ch,-1),0)>0)
for s in vocab:
    core=s.replace('▁','')
    if len(core)==1 and ours(core): keep.add(s)
# BPE 合併規則封閉：保留詞的組成零件也要保留
parts={}
for m in t['model']['merges']:
    a,b=m.split(' ') if isinstance(m,str) else m
    parts.setdefault(a+b,(a,b))
stack=list(keep)
while stack:
    s=stack.pop()
    if s in parts:
        for p in parts[s]:
            if p not in keep: keep.add(p); stack.append(p)
keep={s for s in keep if s in vocab}
old_ids=sorted(vocab[s] for s in keep)
old2new={o:n for n,o in enumerate(old_ids)}
print('kept', len(old_ids), 'of', len(vocab))
assert [old2new[i] for i in range(4)]==[0,1,2,3]
# tokenizer.json
t['model']['vocab']={id2tok[o]:old2new[o] for o in old_ids}
nm=[]
for m in t['model']['merges']:
    a,b=m.split(' ') if isinstance(m,str) else m
    if a in keep and b in keep and a+b in keep: nm.append(m)
t['model']['merges']=nm
t['added_tokens']=[dict(x,id=old2new[x['id']]) for x in t['added_tokens'] if x['content'] in keep]
def fix_pp(pp):
    if isinstance(pp,dict):
        if 'special_tokens' in pp:
            pp['special_tokens']={k:dict(v,ids=[old2new[i] for i in v['ids']]) for k,v in pp['special_tokens'].items() if all(i in old2new for i in v['ids'])}
        for v in pp.values(): fix_pp(v)
    elif isinstance(pp,list):
        for v in pp: fix_pp(v)
fix_pp(t['post_processor'])
json.dump(t, open(f'{OUT}/tokenizer.json','w'), ensure_ascii=False)
tc=json.load(open(X['tokenizer_config.json']))
if tc.get('additional_special_tokens'): tc['additional_special_tokens']=[x for x in tc['additional_special_tokens'] if x in keep]
if 'added_tokens_decoder' in tc:
    tc['added_tokens_decoder']={str(old2new[int(k)]):v for k,v in tc['added_tokens_decoder'].items() if int(k) in old2new}
json.dump(tc, open(f'{OUT}/tokenizer_config.json','w'), ensure_ascii=False, indent=1)
st=json.load(open(X['special_tokens_map.json']))
if st.get('additional_special_tokens'): st['additional_special_tokens']=[x for x in st['additional_special_tokens'] if (x if isinstance(x,str) else x['content']) in keep]
json.dump(st, open(f'{OUT}/special_tokens_map.json','w'), ensure_ascii=False, indent=1)
json.dump(old_ids, open(f'{OUT}/old_ids.json','w'))
# 模型
from transformers import AutoModelForSeq2SeqLM
m=AutoModelForSeq2SeqLM.from_pretrained('facebook/nllb-200-distilled-600M')
idx=torch.tensor(old_ids)
W=m.model.shared.weight.data[idx].clone()
emb=torch.nn.Embedding(len(old_ids), W.shape[1], padding_idx=1); emb.weight.data=W
m.model.shared=emb; m.model.encoder.embed_tokens.weight=emb.weight; m.model.decoder.embed_tokens.weight=emb.weight
m.lm_head=torch.nn.Linear(W.shape[1], len(old_ids), bias=False); m.lm_head.weight=emb.weight
m.config.vocab_size=len(old_ids)
m.save_pretrained(OUT)
gc=json.load(open(X['generation_config.json'])); json.dump(gc, open(f'{OUT}/generation_config.json','w'), indent=1)
print('saved')
