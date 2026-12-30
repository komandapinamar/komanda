## AWS production

The production OpenTofu root is `infra/aws/production` in Northern Virginia
(`us-east-1`). EC2 and private PostgreSQL 17 share a VPC and availability zone.
RDS uses one db.t4g.micro, 20 GiB gp3 and seven days of backups. EC2 uses a
t3.medium with 30 GiB gp3. The root also provisions an IPv4 address, media
bucket, CloudWatch log group, SNS topic and workload role.

From this root, initialize with
`tofu init -backend-config=bucket=YOUR_EXISTING_VERSIONED_STATE_BUCKET` and
review `tofu plan -var=app_ami_id=YOUR_APPROVED_AMI`. Use an x86_64 image
with SSM Agent. Install Dokploy and deploy the application through Systems
Manager, configure TLS, and point the existing DNS zone to the app IP at cutover.
Create separate migration and runtime database roles before connecting the app.
After linking the WhatsApp number through AWS and Meta, configure its event
destination to the provisioned SNS topic and supply its ARN to the workload role.

Run Next.js, Fastify, the outbox dispatcher and payment reconciliation on the
same host. The outbox process sends [new cash order alerts for Express
via Telegram](../../../TELEGRAM.md). Telegram runs independently of Meta.
For opt-in order-ready messages to customers, configure AWS_WHATSAPP_PHONE_NUMBER_ID,
WHATSAPP_META_API_VERSION and KOMANDA_WHATSAPP_READY_TEMPLATE on the outbox
process after Meta approves the Spanish (Argentina) template. Removing the AWS
sender pauses those messages and preserves queued events. At cutover stop any
previously deployed standalone WhatsApp process before enabling the shared
sender. Review stale pending events first. Keep the local print agent at the
restaurant.

Budget at 730 hours/month: approximately USD 50.90 fixed for EC2, EBS, IPv4,
RDS, RDS storage and one existing Route 53 zone. Allow roughly USD 55–65/month
with light variable usage before WhatsApp, taxes, and domain renewal. Message
charges depend on recipient, template and volume. The S3 backend bucket and DNS
zone are existing prerequisites. Link the WABA interactively in Meta/AWS.
