import cardStyles from "@/styles/backoffice-card.module.css";
import {
  RiArrowUpLine,
  RiRobot2Fill,
  RiSparkling2Fill,
} from "@remixicon/react";

const conversation = [
  { agent: true, text: "Hola. ¿Qué te gustaría revisar del negocio hoy?" },
  { agent: false, text: "Mostrame cómo vienen las ventas esta semana." },
  {
    agent: true,
    text: "Podemos comparar la facturación y el ticket promedio con la semana pasada.",
  },
  { agent: false, text: "¿Y cuándo se junta la mayor cantidad de pedidos?" },
  { agent: true, text: "Te muestro la demanda por día y los picos por turno." },
  { agent: false, text: "¿En esos turnos también hay más demora en cocina?" },
  {
    agent: true,
    text: "Podemos cruzar los picos con el tiempo de preparación para ver dónde se acumulan los pedidos.",
  },
  { agent: false, text: "Dale, compará el mediodía con la noche." },
  {
    agent: true,
    text: "Te armo el comparativo con pedidos, ticket promedio y demora de cada turno.",
  },
];

export function BackofficeChatPreview({ tabIndex }: { tabIndex?: number }) {
  return (
    <article
      className={`${cardStyles.surface} relative isolate flex min-h-64 flex-col overflow-hidden bg-[#2d2b2d] p-5 text-white sm:p-6`}
      aria-labelledby="backoffice-chat-heading"
      tabIndex={tabIndex}
    >
      <h2
        id="backoffice-chat-heading"
        className="flex items-center gap-2 text-xl font-semibold tracking-tight"
      >
        <RiSparkling2Fill size={19} aria-hidden /> AI Agent
      </h2>
      <div
        aria-hidden="true"
        className="pointer-events-none mt-4 flex flex-1 flex-col gap-2 select-none text-sm opacity-65 blur-[2px]"
      >
        <div className="relative min-h-76 flex-1 overflow-hidden mask-[linear-gradient(to_bottom,transparent,#000_12%)]">
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 leading-4">
            {conversation.map(({ agent, text }) =>
              agent ? (
                <div key={text} className="flex items-start gap-2 pr-4">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-indigo-500">
                    <RiRobot2Fill size={14} />
                  </span>
                  <p className="rounded-2xl rounded-tl-sm bg-white/12 px-3 py-1.5">
                    {text}
                  </p>
                </div>
              ) : (
                <p key={text} className="ml-auto max-w-[83%] rounded-2xl rounded-tr-sm bg-cyan-200/85 px-3 py-1.5 text-neutral-900">
                  {text}
                </p>
              ),
            )}
          </div>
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
