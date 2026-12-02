import type { OverviewData } from "./shared";
import { useState } from "react";
import { MetricInfo } from "./MetricInfo";
import { card, title, cardTitles, Map } from "./shared";
import styles from "../Overview.module.css";
export function LocationCard({
  location,
}: {
  location: OverviewData["location"];
}) {
  const [mapLabel, setMapLabel] = useState("locality");
  const addressParts =
    location?.formattedAddress
      ?.split(",")
      .map((part) => part.trim())
      .filter(Boolean) ?? [];
  // Photon orders locality, region and country at the end of a complete address.
  const locality =
    addressParts.length >= 4
      ? [addressParts.at(-3), addressParts.at(-1)].join(", ")
      : (location?.formattedAddress ?? undefined);
  return (
    <article
      tabIndex={0}
      className={card + " isolate min-h-64 overflow-hidden bg-[#bceef6]"}
      data-business-tour-area="Punto de venta" data-business-tour-description="Ubicá tu local principal y elegí qué dirección mostrar en el pin."
    >
      {location && (
        <div className={`${styles.map} ${styles.mapPreview}`}>
          <Map
            position={[location.lat, location.lng]}
            editable={false}
            previewLabel={{
              locality:
                mapLabel === "address"
                  ? (location.formattedAddress ?? undefined)
                  : locality,
            }}
          />
        </div>
      )}
      <div className={styles.mapHeading}>
        <h2 className={title}>{cardTitles.location}</h2>
        <div className={styles.mapTools}>
          <span>Local principal</span>
          <MetricInfo section="location" />
          {location && (
            <select
              aria-label="Información del pin"
              value={mapLabel}
              onChange={(event) => setMapLabel(event.target.value)}
            >
              <option value="locality">Localidad</option>
              <option value="address">Dirección</option>
            </select>
          )}
        </div>
      </div>
      {!location && <p className="mt-3">Ubicación pendiente de confirmar.</p>}
    </article>
  );
}
