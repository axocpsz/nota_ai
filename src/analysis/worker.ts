import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import model from '../../engine/models/nmp.onnx?url'
import { NoteDecoder } from './decoder'
import { infer } from './inference'
import { PianoDecoder } from './piano'
import { step, pianoStep, type InputMessage, type OutputMessage } from './windows'

ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href }

let decoder: NoteDecoder | PianoDecoder
let session: ort.InferenceSession
let length = 0
let offset = 0
const send = (data: OutputMessage) => self.postMessage(data)

self.onmessage = async ({ data }: MessageEvent<InputMessage>) => {
  try {
    if (data.type === 'init') {
      decoder = data.piano ? new PianoDecoder(data.options) : new NoteDecoder(data.options)
      length = data.length
      let bytes: Uint8Array
      if (data.piano) bytes = new Uint8Array(data.piano)
      else {
        const response = await fetch(model)
        if (!response.ok) throw new Error('Встроенная модель Basic Pitch недоступна')
        bytes = new Uint8Array(await response.arrayBuffer())
      }
      session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] })
    } else if (decoder instanceof PianoDecoder) {
      await decoder.push(ort, session, data.block, offset, length)
      offset += pianoStep
    } else {
      const prediction = await infer(ort, session, data.block)
      decoder.push(prediction, data.block, offset, length)
      offset += step
    }
    if (offset < length) {
      send({ type: 'next', offset })
    } else {
      await session.release()
      send({ type: 'complete', notes: decoder.result() })
    }
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
