import cardStyles from "@/styles/backoffice-card.module.css";
import {
  RiArrowUpLine,
  RiRobot2Fill,
  RiSparkling2Fill,
} from "@remixicon/react";

export function BackofficeChatPreview() {
  return (
    <article
      className={`${cardStyles.surface} relative isolate flex min-h-64 flex-col overflow-hidden bg-[#2d2b2d] p-5 text-white sm:p-6`}
      aria-labelledby="backoffice-chat-heading"
    >
      <h2
        id="backoffice-chat-heading"
        className="flex items-center gap-2 text-xl font-semibold tracking-tight"
      >
        <RiSparkling2Fill size={19} aria-hidden /> AI Agent
      </h2>
      <div
        aria-hidden="true"
        className="pointer-events-none mt-4 flex flex-1 flex-col justify-end gap-2.5 select-none text-sm opacity-65 blur-[3px]"
      >
        <div className="flex items-start gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-indigo-500">
            <RiRobot2Fill size={14} />
          </span>
          <p className="max-w-[83%] rounded-2xl rounded-tl-sm bg-white/12 px-3 py-2">
            Hola. ¿Qué te gustaría revisar del negocio hoy?
          </p>
        </div>
        <p className="ml-auto max-w-[83%] rounded-2xl rounded-tr-sm bg-cyan-200/85 px-3 py-2 text-neutral-900">
          Mostrame cómo vienen las ventas.
        </p>
        <div className="flex items-start gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-indigo-500">
            <RiRobot2Fill size={14} />
          </span>
          <p className="max-w-[83%] rounded-2xl rounded-tl-sm bg-white/12 px-3 py-2">
            Podemos comparar la facturación, el ticket promedio y las horas de
            mayor demanda.
          </p>
        </div>
        <p className="ml-auto max-w-[83%] rounded-2xl rounded-tr-sm bg-cyan-200/85 px-3 py-2 text-neutral-900">
          ¿Y en qué horario tuvimos más pedidos?
        </p>
        <div className="flex items-start gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-indigo-500">
            <RiRobot2Fill size={14} />
          </span>
          <p className="max-w-[83%] rounded-2xl rounded-tl-sm bg-white/12 px-3 py-2">
            Te muestro los picos por hora para que puedas comparar cada turno.
          </p>
        </div>
        <div className="mt-1 flex h-9 items-center justify-between rounded-full bg-white/10 px-4 text-white/65">
          Escribí un mensaje <RiArrowUpLine size={18} />
        </div>
      </div>
      <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/15">
        <p className="text-base font-semibold text-white drop-shadow-lg">
          Próximamente
        </p>
      </div>
    </article>
  );
}
