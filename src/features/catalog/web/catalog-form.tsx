import dynamic from "next/dynamic";

export const MediaUploader = dynamic(() => import("./MediaUploader").then((module) => module.MediaUploader), {
  loading: () => <p role="status">Cargando el selector de archivos…</p>,
});

export const inputClass =
  "w-full rounded-2xl border border-white/12 bg-[#101013]/90 px-3.5 py-2.5 text-sm text-[#f4f3f1] placeholder:text-[#9b9ba4] outline-none transition focus:border-white/30 focus:ring-2 focus:ring-white/15";
