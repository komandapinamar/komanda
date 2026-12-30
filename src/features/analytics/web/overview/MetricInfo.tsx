import { RiInformationLine } from "@remixicon/react";
import { Button, OverlayArrow, Tooltip, TooltipTrigger } from "react-aria-components";
import { cardTitles, type CardKey } from "./shared";
import styles from "../Overview.module.css";

const descriptions: Record<CardKey, [string, string]> = {
  revenue: ["Total de los pedidos pagados y monto promedio por pedido en el período elegido.", "Analítica → Evolución de ventas y resumen financiero."],
  demand: ["Compara la cantidad de pedidos de cada día de la semana con el día de mayor demanda.", "Analítica → Mapa de calor por día y hora."],
  peak: ["Muestra la hora del día en la que se concentraron más pedidos durante el período.", "Analítica → Mapa de calor por día y hora."],
  location: ["Muestra la ubicación confirmada del local principal.", "Configuración → Datos operativos, ubicación y horarios."],
  operation: ["Muestra los pedidos que están pendientes en cocina.", "Analítica → Rendimiento de cocina."],
};

export function MetricInfo({ section, showInvoices }: { section: CardKey; showInvoices?: boolean }) {
  const [description, destination] = descriptions[section];
  return (
    <TooltipTrigger delay={160} closeDelay={140}>
      <Button className={styles.metricInfo} aria-label={`Información sobre ${cardTitles[section].toLocaleLowerCase("es-AR")}`}>
        <RiInformationLine size={18} aria-hidden />
      </Button>
      <Tooltip className={styles.metricTooltip} placement="bottom" offset={9} arrowBoundaryOffset={12}>
        <OverlayArrow className={styles.metricTooltipArrow}><span /></OverlayArrow>
        <div className={styles.metricTooltipBody}>
          <p>{description}</p>
          {showInvoices && <p>Se cuentan las facturas autorizadas por ARCA según su fecha de emisión.</p>}
          <p>{destination}</p>
        </div>
      </Tooltip>
    </TooltipTrigger>
  );
}
