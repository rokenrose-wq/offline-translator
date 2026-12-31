import os, onnx
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer
from onnxruntime.quantization import quantize_dynamic, QuantType
for n in ['encoder_model','decoder_model_merged']:
    m=onnx.load(f'onnx_fp32/{n}.onnx')
    q=MatMulNBitsQuantizer(m, block_size=32, is_symmetric=True)
    q.process()
    onnx.save_model(q.model.model, f'onnx_q/{n}_q4tmp.onnx', save_as_external_data=True, location=f'{n}_q4tmp.data')
    quantize_dynamic(f'onnx_q/{n}_q4tmp.onnx', f'onnx_q/{n}_q4.onnx', weight_type=QuantType.QUInt8,
        per_channel=False, reduce_range=False, op_types_to_quantize=['Gather'], extra_options={'EnableSubgraph': True})
    os.remove(f'onnx_q/{n}_q4tmp.onnx'); os.remove(f'onnx_q/{n}_q4tmp.data')
    print(n, os.path.getsize(f'onnx_q/{n}_q4.onnx')/1e6, flush=True)
