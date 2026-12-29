import type * as Ort from 'onnxruntime-web'
import { bins, inputLength, outputRows, type Prediction } from './windows'

const inputName = 'serving_default_input_2:0'

export async function infer(
  runtime: typeof Ort,
  session: Ort.InferenceSession,
  block: Float32Array,
): Promise<Prediction> {
  if (block.length !== inputLength || block.some((x) => !Number.isFinite(x))) {
    throw new Error('В аудиоданных обнаружены повреждённые отсчёты')
  }
  const input = new runtime.Tensor('float32', block, [1, inputLength, 1])
  try {
    const outputs = await session.run({ [inputName]: input })
    try {
      function matrix(index: number, columns: number) {
        const tensor = outputs['StatefulPartitionedCall:' + index]
        if (
          !(tensor?.data instanceof Float32Array) ||
          tensor.data.length !== outputRows * columns
        ) {
          throw new Error('Формат выхода Basic Pitch несовместим с этой версией Nota')
        }
        // Keep only this window, independent of the lifetime of the ORT tensors.
        return tensor.data.slice()
      }
      return { notes: matrix(1, bins), attacks: matrix(2, bins), contours: matrix(0, bins * 3) }
    } finally {
      for (const tensor of Object.values(outputs)) tensor.dispose()
    }
  } finally {
    input.dispose()
  }
}
