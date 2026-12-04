import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";

const modelSize = 320;
const pixels = modelSize * modelSize;
const maxImageEdge = 1600;
// U²-NetP (Apache-2.0); browser inference keeps the original photo local.
const modelUrl = "https://huggingface.co/Heliosoph/u2net-onnx/resolve/7fc34deee10329bc039c10a73b98090d0c6f5c59/u2netp.onnx";
let session: Promise<InferenceSession> | undefined;

function getSession() {
  env.wasm.numThreads = 1;
  env.wasm.wasmPaths = {
    wasm: new URL("onnxruntime-web/ort-wasm-simd-threaded.wasm", import.meta.url).href,
  };
  session ??= InferenceSession.create(modelUrl, { executionProviders: ["wasm"] }).catch((error: unknown) => {
    session = undefined;
    throw error;
  });
  return session;
}

function canvasContext(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("El navegador no pudo procesar la imagen.");
  return context;
}

export async function removeProductBackground(image: Blob) {
  const bitmap = await createImageBitmap(image);
  try {
    const mask = canvasContext(modelSize, modelSize);
    mask.drawImage(bitmap, 0, 0, modelSize, modelSize);
    const data = mask.getImageData(0, 0, modelSize, modelSize);
    const mean = [0.485, 0.456, 0.406];
    const standardDeviation = [0.229, 0.224, 0.225];
    const input = new Float32Array(pixels * 3);
    for (let channel = 0; channel < 3; channel++) {
      for (let pixel = 0; pixel < pixels; pixel++) {
        input[channel * pixels + pixel] =
          (data.data[pixel * 4 + channel] / 255 - mean[channel]) / standardDeviation[channel];
      }
    }

    const model = await getSession();
    const outputName = model.outputNames[0];
    const results = await model.run(
      { [model.inputNames[0]]: new Tensor("float32", input, [1, 3, modelSize, modelSize]) },
      [outputName],
    );
    const prediction = results[outputName].data as Float32Array;
    let min = Infinity;
    let max = -Infinity;
    for (const confidence of prediction) {
      min = Math.min(min, confidence);
      max = Math.max(max, confidence);
    }
    if (max - min < 0.01) throw new Error("No se pudo distinguir el producto del fondo.");

    for (let pixel = 0; pixel < pixels; pixel++) {
      const confidence = (prediction[pixel] - min) / (max - min);
      data.data[pixel * 4 + 3] = ((confidence - 0.08) / 0.84) * 255;
    }
    mask.putImageData(data, 0, 0);

    const scale = Math.min(1, maxImageEdge / Math.max(bitmap.width, bitmap.height));
    const output = canvasContext(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const { width, height } = output.canvas;
    output.drawImage(bitmap, 0, 0, width, height);
    output.globalCompositeOperation = "destination-in";
    output.drawImage(mask.canvas, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => output.canvas.toBlob(resolve, "image/webp", 0.92));
    if (!blob) throw new Error("No se pudo generar la imagen sin fondo.");
    return new File([blob], blob.type === "image/webp" ? "producto-sin-fondo.webp" : "producto-sin-fondo.png", {
      type: blob.type,
    });
  } finally {
    bitmap.close();
  }
}
