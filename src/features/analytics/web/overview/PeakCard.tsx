import { card, CardHeading } from "./shared";
import styles from "../Overview.module.css";
export function PeakCard({
  hour,
  loading,
  onOpen,
}: {
  hour: number | null | undefined;
  loading: boolean;
  onOpen: () => void;
}) {
  return (
    <article className={card + " bg-[#c2d4c8]"}>
      <div className="mb-4">
        <CardHeading section="peak" onOpen={onOpen} />
      </div>
      <div className={styles.clockWrap}>
        <div
          className={styles.clock}
          role="img"
          data-idle={hour == null || loading}
          aria-label={
            hour == null ? "Sin hora pico registrada" : `Hora pico: ${hour}:00`
          }
        >
          <span className={styles.clockCrown} aria-hidden />
          <span className={styles.clockPusher} data-side="left" aria-hidden />
          <span className={styles.clockPusher} data-side="right" aria-hidden />
          <svg
            className={styles.clockFace}
            viewBox="0 0 320 320"
            width="320"
            height="320"
            aria-hidden="true"
            shapeRendering="geometricPrecision"
          >
            <circle
              cx="160"
              cy="160"
              r="158"
              fill="#f7faf8"
              stroke="#ffffff"
              strokeWidth="3"
            />
            {Array.from({ length: 120 }, (_, index) => {
              const major = index % 10 === 0;
              return (
                <line
                  key={index}
                  x1="160"
                  x2="160"
                  y1="8"
                  y2={major ? "20" : "13"}
                  transform={`rotate(${index * 3} 160 160)`}
                  stroke={major ? "#61756b" : "#b8c8c0"}
                  strokeWidth={major ? "1.6" : "0.8"}
                  strokeLinecap="round"
                />
              );
            })}
            <circle
              cx="160"
              cy="160"
              r="105"
              fill="none"
              stroke="#dde5df"
              strokeWidth="1"
            />
          </svg>
          <span className={styles.clockArc} aria-hidden />
          <span
            className={`${styles.clockHand} ${styles.clockMinuteHand}`}
            style={{ transform: `rotate(${hour == null ? 55 : 0}deg)` }}
            aria-hidden
          />
          <span
            className={`${styles.clockHand} ${styles.clockHourHand}`}
            style={{
              transform: `rotate(${hour == null ? -60 : (hour % 12) * 30}deg)`,
            }}
            aria-hidden
          />
          <span className={styles.clockCenter} aria-hidden />
          <div aria-hidden="true">
            {Array.from({ length: 12 }, (_, index) => {
              const angle = (index * Math.PI) / 6;
              return (
                <span
                  key={index}
                  className={styles.clockNumber}
                  style={{
                    left: `${50 + 42 * Math.sin(angle)}%`,
                    top: `${50 - 42 * Math.cos(angle)}%`,
                  }}
                >
                  {index || 12}
                </span>
              );
            })}
          </div>
        </div>
      </div>
      {loading ? (
        <span
          role="status"
          aria-label="Cargando hora pico"
          className="ml-auto block h-4 w-20 rounded-full bg-black/10 motion-safe:animate-pulse"
        />
      ) : (
        <p className={styles.clockCaption} data-empty={hour == null}>
          <span>Hora pico</span>
          <strong>
            {hour == null ? "Sin datos en este período" : `${hour}:00`}
          </strong>
        </p>
      )}
    </article>
  );
}
