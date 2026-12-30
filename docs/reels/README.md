# Avisos de cocina en Reels

La carta de gastronomía muestra junto al precio cómo vienen saliendo los pedidos de ese producto o combo en el local. El aviso se actualiza cada 10 segundos mientras la carta está visible. No indica una hora de entrega.

| Sale rápido | Con demora | Con el carrito en una pantalla de 320 px |
| --- | --- | --- |
| <img src="sale-rapido.png" width="240" alt="Rayo verde y texto Sale rápido junto al precio de la pizza"> | <img src="con-demora.png" width="240" alt="Reloj ámbar y texto Con demora junto al precio de la misma pizza"> | <img src="con-carrito.png" width="240" alt="El aviso se acomoda debajo del precio y queda visible el botón Ver pedido"> |

## Cuándo aparece cada aviso

- **Sale rápido** si los últimos tres pedidos tardaron hasta 10 minutos cada uno y ningún pedido en curso lleva 10 minutos o más.
- **Con demora** si al menos dos pedidos siguen en cocina después de 20 minutos, o si el último y al menos otro de los tres últimos tardaron 20 minutos o más.
- **Sin aviso** cuando falta evidencia, los tiempos son intermedios o el local no recibe pedidos inmediatos. Si se corta la conexión o pasan 30 segundos sin datos, el aviso desaparece. El carrito sigue disponible.

Para tomar como referencia pedidos terminados, tienen que haberse marcado tres como listos en los últimos 30 minutos y el más reciente en los últimos 10. La advertencia por dos pedidos pendientes puede aparecer aunque todavía no haya tres pedidos terminados.

## Qué se mide

Komanda registra cuándo queda listo el pedido completo. Para atribuir el tiempo a un producto, se usan pedidos pagos de un único producto o combo de la sede primaria, creados en las últimas dos horas. Varias unidades del mismo producto cuentan como una muestra. Se excluyen los pedidos mixtos, programados y cancelados.

El tiempo empieza cuando la comanda ingresa a cocina. Si el cliente paga en caja, la espera previa al cobro queda afuera. El tiempo termina cuando cocina marca el pedido como listo, independientemente de cuándo lo retire el cliente.
