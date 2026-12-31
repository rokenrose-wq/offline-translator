import pyarrow.parquet as pq, glob, json, collections, sys
from tokenizers import Tokenizer
import opencc
cc=opencc.OpenCC('t2s')
base='/root/.cache/huggingface/hub/'
tok=Tokenizer.from_file(glob.glob(base+'models--facebook--nllb-200-distilled-600M/snapshots/*/tokenizer.json')[0])
LIMIT=int(sys.argv[1])*1_000_000
counts=collections.Counter(); per={}
for l in ['th','vi','id','tl','zh','en']:
    f=glob.glob(base+f'datasets--wikimedia--wikipedia/snapshots/*/20231101.{l}/train-00000-*.parquet')[0]
    t=pq.read_table(f, columns=['text'])
    n=0; c=collections.Counter(); batch=[]
    for s in t.column('text').to_pylist():
        if l=='zh': s=cc.convert(s)
        batch.append(s); n+=len(s)
        if len(batch)>=2000:
            for e in tok.encode_batch(batch, add_special_tokens=False): c.update(e.ids)
            batch=[]
        if n>LIMIT: break
    for e in tok.encode_batch(batch, add_special_tokens=False): c.update(e.ids)
    per[l]=c; counts.update(c)
    print(l, n//1_000_000,'M chars', len(c),'unique', flush=True)
json.dump({k:dict(v) for k,v in per.items()}, open('counts.json','w'))
for th in [1,2,3,5,10]:
    print('freq>=',th, sum(1 for v in counts.values() if v>=th))
