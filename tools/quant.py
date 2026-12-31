import sys, os
from onnxruntime.quantization import quantize_dynamic, QuantType
for n in ['encoder_model','decoder_model_merged']:
    quantize_dynamic(f'onnx_fp32/{n}.onnx', f'onnx_q/{n}_quantized.onnx', weight_type=QuantType.QUInt8,
        per_channel=False, reduce_range=False, op_types_to_quantize=['MatMul','Gather'],
        extra_options={'EnableSubgraph': True, 'MatMulConstBOnly': True})
    print(n, os.path.getsize(f'onnx_q/{n}_quantized.onnx')/1e6, flush=True)
