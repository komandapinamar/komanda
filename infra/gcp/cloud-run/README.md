# Deploy automático a Cloud Run

Cada push a `main` (incluido un merge) ejecuta [Deploy to Cloud Run](../../../.github/workflows/cloud-run.yml).
GitHub Actions construye la imagen `linux/amd64` desde `src/Dockerfile`, la publica
en Artifact Registry y actualiza por digest un servicio existente. No despliega
desde PRs ni espera a Core CI; si se quiere impedir un despliegue con CI en rojo,
los checks correspondientes deben ser obligatorios antes de integrar a `main`.

## Configuración antes del merge

1. Confirmar el servicio de Cloud Run (un contenedor) y el repositorio Docker de
   Artifact Registry en el mismo proyecto GCP. El servicio debe tener configurados
   el comando, el puerto (`PORT`; para Next.js puede usarse 3000) y los secretos
   necesarios. El workflow solo actualiza la imagen: no cambia IAM, secretos,
   tráfico ni DNS, no despliega otros roles y no ejecuta migraciones.
2. Configurar [Workload Identity Federation para GitHub Actions](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines#github-actions)
   sin claves JSON. Restringir el proveedor al ID numérico del repositorio
   `komandapinamar/komanda` (`assertion.repository_id`) y comprobar `assertion.ref == 'refs/heads/main'`
   y `assertion.workflow_ref == 'komandapinamar/komanda/.github/workflows/cloud-run.yml@refs/heads/main'`.
   Otorgar `roles/iam.workloadIdentityUser` al principal federado de ese repositorio
   sobre una cuenta de servicio dedicada al despliegue.
3. Darle a esa cuenta `roles/artifactregistry.writer` sobre el repositorio Docker,
   `roles/run.developer` sobre el servicio y `roles/iam.serviceAccountUser` sobre la
   cuenta de runtime del servicio.
4. Cargar estas variables en **Settings → Secrets and variables → Actions → Variables**:

   | Variable | Valor |
   | --- | --- |
   | `GCP_PROJECT_ID` | ID del proyecto de GCP |
   | `CLOUD_RUN_REGION` | Región del servicio |
   | `CLOUD_RUN_SERVICE` | Nombre del servicio existente |
   | `GAR_LOCATION` | Ubicación del repositorio de Artifact Registry |
   | `GAR_REPOSITORY` | Nombre del repositorio Docker |
   | `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/POOL/providers/PROVIDER` |
   | `GCP_DEPLOY_SERVICE_ACCOUNT` | Correo de la cuenta de servicio dedicada |

Si el objetivo es que cada revisión nueva reciba tráfico automáticamente, confirmar
que el servicio envíe el tráfico a la **última revisión**. Si el tráfico está fijado
a revisiones concretas, el workflow creará una revisión sin cambiar ese reparto.
Revisar si ya hay un trigger de Cloud Build para el mismo servicio y rama antes de
activar un segundo mecanismo de despliegue. Este cambio no configura Railway.

## Verificación y rollback

Después del merge, verificar que el workflow termine correctamente, que la revisión
esperada esté lista y reciba el tráfico previsto, y que `/api/health` responda desde
la URL desplegada. Si hace falta volver atrás, reasignar el tráfico a la última
revisión sana desde la consola de Cloud Run, y revertir o corregir el cambio en `main`.
