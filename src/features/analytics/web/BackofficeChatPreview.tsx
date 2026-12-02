import { RiArrowUpLine, RiChat3Line } from "@remixicon/react";

export function BackofficeChatPreview() {
  return (
    <article
      className="relative isolate min-h-56 overflow-hidden rounded-3xl bg-[#2d2b2d] p-5 text-white sm:p-6"
      aria-labelledby="backoffice-chat-heading"
    >
      <h2
        id="backoffice-chat-heading"
        className="flex items-center gap-2 text-lg font-semibold tracking-tight"
      >
        <RiChat3Line size={19} aria-hidden /> Chat de operaciones
      </h2>
      <div
        aria-hidden="true"
        className="pointer-events-none mt-5 grid gap-4 select-none blur-[4px]"
      >
        <div className="w-4/5 rounded-2xl bg-white/10 p-4">
          <div className="mb-2 h-2 w-5/6 rounded bg-white/30" />
          <div className="h-2 w-2/3 rounded bg-white/20" />
        </div>
        <div className="ml-auto h-8 w-1/2 rounded-full bg-[#a4dbe5]/35" />
        <div className="flex h-10 items-center justify-between rounded-full bg-white/10 px-4 text-sm text-white/50">
          Escribí un mensaje <RiArrowUpLine size={18} />
        </div>
      </div>
      <p className="absolute left-1/2 top-[57%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/20 bg-[#242426]/90 px-4 py-2 text-sm font-medium shadow-lg">
        Próximamente
      </p>
    </article>
  );
}
