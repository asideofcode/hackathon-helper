# Deploy AutoCua to AWS

Simple guide to stand up a shared AutoCua “cloud computer” on EC2. Claude runs via **Bedrock on the instance** (no Anthropic API key on the box). Tokens and SSH keys stay on your laptop and on the instance — never in git.

Region used here: **`eu-west-2`**. Change it if you prefer another Bedrock region.

---

## What you get

| Piece | Role |
|---|---|
| EC2 (`m7i.large` or similar) | Chrome + AutoCua agent |
| Task API `:8080` | Queue / wait / screenshots |
| MCP `:8081` | Cursor / MCP clients |
| IAM instance profile | Bedrock invoke |
| SSH key + bearer tokens | Auth (local files only) |

Approx cost while running: an `m7i.large` is on the order of ~\$0.10/hour in `eu-west-2`. **Stop the instance when idle.**

---

## Prerequisites

- AWS CLI configured (`aws sts get-caller-identity` works)
- Permission to create EC2, IAM roles, security groups, and key pairs
- Bedrock model access in the region for the model you want (default `claude-opus-4.7`)
- This folder: `hackathon-helper/autocua-cloud/`

---

## 1. SSH key

```bash
aws ec2 create-key-pair \
  --region eu-west-2 \
  --key-name autocua-computer \
  --query 'KeyMaterial' \
  --output text > ~/.ssh/autocua-computer.pem
chmod 600 ~/.ssh/autocua-computer.pem
```

If the key already exists in AWS, download is impossible — create a new name or import your own public key.

---

## 2. IAM role (Bedrock)

```bash
# Trust policy for EC2
cat > /tmp/autocua-trust.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "ec2.amazonaws.com" },
    "Action": "sts:AssumeRole"
  }]
}
EOF

aws iam create-role \
  --role-name AutocuaComputer \
  --assume-role-policy-document file:///tmp/autocua-trust.json

cat > /tmp/autocua-bedrock.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": [
      "bedrock:InvokeModel",
      "bedrock:InvokeModelWithResponseStream",
      "bedrock:Converse",
      "bedrock:ConverseStream"
    ],
    "Resource": "*"
  }]
}
EOF

aws iam put-role-policy \
  --role-name AutocuaComputer \
  --policy-name BedrockInvoke \
  --policy-document file:///tmp/autocua-bedrock.json

aws iam create-instance-profile --instance-profile-name AutocuaComputer
aws iam add-role-to-instance-profile \
  --instance-profile-name AutocuaComputer \
  --role-name AutocuaComputer
```

Wait a few seconds for the instance profile to propagate before launching.

---

## 3. Security group

Only your (and teammates’) public IPs should reach SSH. Prefer keeping **8080/8081 closed to the world** and using the SSH tunnel (`./ac.sh tunnel`). If you open those ports publicly, anyone with the bearer token can drive the browser.

```bash
MY_IP=$(curl -s https://checkip.amazonaws.com | tr -d '[:space:]')

SG=$(aws ec2 create-security-group \
  --region eu-west-2 \
  --group-name autocua-computer \
  --description "AutoCua cloud computer" \
  --query GroupId --output text)

aws ec2 authorize-security-group-ingress --region eu-west-2 --group-id "$SG" \
  --ip-permissions "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=${MY_IP}/32,Description=ssh}]"

# Optional — only if you intentionally expose the APIs (not recommended):
# aws ec2 authorize-security-group-ingress --region eu-west-2 --group-id "$SG" \
#   --ip-permissions "IpProtocol=tcp,FromPort=8080,ToPort=8081,IpRanges=[{CidrIp=${MY_IP}/32}]"
```

Add more teammate IPs the same way when needed.

---

## 4. Launch the instance

Ubuntu 24.04 **amd64** (AutoCua / Chrome path assumes x86_64). User-data runs `setup.sh` on first boot (Chrome, Python venv, AutoCua package).

```bash
cd autocua-cloud

# Current Ubuntu 24.04 amd64 AMI in eu-west-2 (refresh if stale):
AMI=$(aws ec2 describe-images --region eu-west-2 --owners 099720109477 \
  --filters "Name=name,Values=ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*" \
            "Name=state,Values=available" \
  --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text)

INSTANCE=$(aws ec2 run-instances \
  --region eu-west-2 \
  --image-id "$AMI" \
  --instance-type m7i.large \
  --key-name autocua-computer \
  --security-group-ids "$SG" \
  --iam-instance-profile Name=AutocuaComputer \
  --user-data file://setup.sh \
  --block-device-mappings '[{"DeviceName":"/dev/sda1","Ebs":{"VolumeSize":40,"VolumeType":"gp3"}}]' \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=autocua-computer}]' \
  --query 'Instances[0].InstanceId' --output text)

echo "instance: $INSTANCE"
aws ec2 wait instance-running --region eu-west-2 --instance-ids "$INSTANCE"

IP=$(aws ec2 describe-instances --region eu-west-2 --instance-ids "$INSTANCE" \
  --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)
echo "public IP: $IP"
export AUTOCUA_HOST="$IP"
```

First boot takes several minutes (apt + Chrome + uv). Poll until ready:

```bash
until ssh -i ~/.ssh/autocua-computer.pem -o StrictHostKeyChecking=accept-new \
  "ubuntu@$AUTOCUA_HOST" 'test -f /var/lib/cloud/instance/autocua-ready'; do
  echo "waiting for setup.sh…"; sleep 15
done
echo "ready"
```

---

## 5. Deploy the task API + MCP

From your laptop (creates `~/.autocua-cloud-token` and `~/.autocua-cloud-view-token` if missing):

```bash
export AUTOCUA_HOST=<public-ip>
./deploy.sh "$AUTOCUA_HOST"
```

That copies `server.py`, `runner.py`, `cdp.py`, `mcp_server.py`, writes systemd units, and restarts services.

---

## 6. Use it

```bash
export AUTOCUA_HOST=<public-ip>
./ac.sh tunnel          # leave running, or any ./ac.sh command opens it
./ac.sh run "Go to example.com and quote the first heading"
python3 smoke_mcp.py "…"
python3 demo_server.py  # http://127.0.0.1:8765
```

Cursor MCP (via tunnel):

```json
{
  "mcpServers": {
    "autocua-computer": {
      "url": "http://127.0.0.1:18081/mcp",
      "headers": {
        "Authorization": "Bearer <contents of ~/.autocua-cloud-token>"
      }
    }
  }
}
```

Teammate connect steps: see [README.md](README.md) and [MCP.md](MCP.md).

---

## Day-to-day ops

| Action | Command |
|---|---|
| Redeploy code | `./deploy.sh "$AUTOCUA_HOST"` |
| Stop (save money) | `aws ec2 stop-instances --region eu-west-2 --instance-ids <id>` |
| Start again | `aws ec2 start-instances …` then refresh `AUTOCUA_HOST` (IP often changes) |
| Rotate tokens | delete `~/.autocua-cloud-token` and `~/.autocua-cloud-view-token`, then `./deploy.sh …` |
| Add teammate SSH | authorize their `/32` on the security group; share key + tokens out of band |

---

## Secrets checklist

**Never commit:**

- `*.pem` / SSH private keys
- `~/.autocua-cloud-token`, `~/.autocua-cloud-view-token`
- Real public IPs or bearer tokens in docs
- `/tmp/autocua-ip` or similar scratch files

Share IP, key, and tokens via a password manager or secure chat — not the repo.
