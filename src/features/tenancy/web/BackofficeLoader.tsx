import styles from "./BackofficeLoader.module.css";

const koOutline = [
  "M24 24 H56 L56.5 162.9 L201.5 24 H246 L93.8 167.5 L238.8 300 H196.2 L56.5 171.6 L55.5 300.5 H24 Z",
  "M298.6 222.9 C265.8 218.4 239.9 199.6 225.9 170.3 C215.2 147.9 213 116.7 220.1 90.2 C224 75.7 231.9 61 241.9 49.8 C247.6 43.4 260.9 33.6 269.7 29.4 C290.7 19.3 320.3 17.4 343.5 24.7 C374.3 34.4 396.8 59.1 405.7 92.8 C408.8 104.7 410 128.1 408 141.2 C402.1 182.1 373.5 213.4 334.7 221.6 C325.8 223.4 307.3 224.1 298.6 222.9 Z",
  "M329.9 195.4 C343.8 192.3 359 180.9 366.9 167.7 C378.7 147.9 381.2 116.3 373 91.8 C368.7 79.1 364.9 72.8 356.1 63.9 C343.7 51.5 331.8 46.7 313 46.6 C294 46.5 281.2 51.6 269 63.9 C252.8 80.2 245 106.1 248 133.5 C248.6 139.3 250 147.1 251.1 150.8 C257.4 171.4 272.7 188.1 290.6 194 C302.1 197.9 316.5 198.3 329.9 195.4 Z",
];

export function BackofficeLoader({
  variant = "dashboard",
  label = "Cargando",
}: {
  variant?: "dashboard" | "chart" | "card" | "map" | "caption" | "compact";
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} className={styles.loader} data-variant={variant}>
      {([styles.outline, styles.highlight]).map((className) => (
        <svg
          key={className}
          className={className}
          viewBox="0 0 440 325"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <g transform="translate(0 325) scale(1 -1)">
            {koOutline.map((path) => <path key={path} d={path} />)}
          </g>
        </svg>
      ))}
    </div>
  );
}
