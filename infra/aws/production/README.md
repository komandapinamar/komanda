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
destination and SNS publish permission and supply its ARN to the workload role.
