terraform {
  required_version = ">= 1.10, < 2"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
  backend "s3" {
    key          = "komanda/production.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = "us-east-1"
  default_tags {
    tags = { Project = "komanda", Environment = "production" }
  }
}

data "aws_availability_zones" "available" {
  state = "available"
}
resource "aws_vpc" "core" {
  cidr_block           = "10.42.0.0/16"
  enable_dns_hostnames = true
}
resource "aws_subnet" "app" {
  vpc_id            = aws_vpc.core.id
  availability_zone = data.aws_availability_zones.available.names[0]
  cidr_block        = "10.42.0.0/24"
}
resource "aws_subnet" "db" {
  count             = 2
  vpc_id            = aws_vpc.core.id
  availability_zone = data.aws_availability_zones.available.names[count.index]
  cidr_block        = cidrsubnet(aws_vpc.core.cidr_block, 8, count.index + 1)
}
resource "aws_internet_gateway" "core" {
  vpc_id = aws_vpc.core.id
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.core.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.core.id
  }
}
resource "aws_route_table_association" "app" {
  subnet_id      = aws_subnet.app.id
  route_table_id = aws_route_table.public.id
}
resource "aws_security_group" "app" {
  vpc_id = aws_vpc.core.id
  dynamic "ingress" {
    for_each = [80, 443]
    content {
      protocol    = "tcp"
      from_port   = ingress.value
      to_port     = ingress.value
      cidr_blocks = ["0.0.0.0/0"]
    }
  }
  egress {
    protocol    = "-1"
    from_port   = 0
    to_port     = 0
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_security_group" "db" {
  vpc_id = aws_vpc.core.id
  ingress {
    protocol        = "tcp"
    from_port       = 5432
    to_port         = 5432
    security_groups = [aws_security_group.app.id]
  }
}
resource "aws_db_subnet_group" "db" {
  name       = "komanda-production"
  subnet_ids = aws_subnet.db[*].id
}
resource "aws_db_instance" "core" {
  identifier                  = "komanda-production"
  engine                      = "postgres"
  engine_version              = "17"
  instance_class              = "db.t4g.micro"
  allocated_storage           = 20
  storage_type                = "gp3"
  storage_encrypted           = true
  multi_az                    = false
  availability_zone           = aws_subnet.app.availability_zone
  db_subnet_group_name        = aws_db_subnet_group.db.name
  vpc_security_group_ids      = [aws_security_group.db.id]
  publicly_accessible         = false
  db_name                     = "komanda"
  username                    = "komanda_admin"
  manage_master_user_password = true
  backup_retention_period     = 7
  deletion_protection         = true
  skip_final_snapshot         = false
  final_snapshot_identifier   = "komanda-production-final"
}
variable "app_ami_id" {
  type        = string
  description = "Approved x86_64 AMI in us-east-1 with SSM Agent installed."
}
resource "aws_iam_role" "app" {
  name_prefix        = "komanda-prod-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.app.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}
resource "aws_iam_instance_profile" "app" {
  role = aws_iam_role.app.name
}
resource "aws_instance" "app" {
  ami                    = var.app_ami_id
  instance_type          = "t3.medium"
  subnet_id              = aws_subnet.app.id
  vpc_security_group_ids = [aws_security_group.app.id]
  iam_instance_profile   = aws_iam_instance_profile.app.name
  metadata_options {
    http_tokens = "required"
  }
  root_block_device {
    volume_type = "gp3"
    volume_size = 30
    encrypted   = true
  }
  tags = { Name = "komanda-production" }
}
resource "aws_eip" "app" {
  domain     = "vpc"
  instance   = aws_instance.app.id
  depends_on = [aws_internet_gateway.core]
}
resource "aws_s3_bucket" "media" {
  bucket_prefix = "komanda-prod-media-"
}
resource "aws_s3_bucket_public_access_block" "media" {
  bucket                  = aws_s3_bucket.media.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_cloudwatch_log_group" "app" {
  name              = "/komanda/production"
  retention_in_days = 14
}
resource "aws_sns_topic" "whatsapp" {
  name = "komanda-production-whatsapp-events"
}
variable "whatsapp_phone_arns" {
  type        = set(string)
  default     = []
  description = "AWS phone-number ARNs after Meta onboarding in us-east-1."
}
resource "aws_iam_role_policy" "runtime" {
  role = aws_iam_role.app.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${aws_s3_bucket.media.arn}/*" },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.app.arn}:*" }
      ], length(var.whatsapp_phone_arns) == 0 ? [] : [
      { Effect = "Allow", Action = ["social-messaging:SendWhatsAppMessage"], Resource = var.whatsapp_phone_arns }
    ])
  })
}
output "app_ip" {
  value = aws_eip.app.public_ip
}
output "database_endpoint" {
  value = aws_db_instance.core.endpoint
}
output "whatsapp_events_topic" {
  value = aws_sns_topic.whatsapp.arn
}

data "aws_caller_identity" "current" {}
resource "aws_sns_topic_policy" "whatsapp" {
  arn = aws_sns_topic.whatsapp.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "social-messaging.amazonaws.com" }
      Action    = "sns:Publish"
      Resource  = aws_sns_topic.whatsapp.arn
      Condition = { StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id } }
    }]
  })
}
