# Runs on the second machine as a member of the docker group: `up.sh node2` sends it over SSH with K3S_TOKEN, LAN, SERVER and ME in front.
# Everything stays in one container and three volumes; the network and the firewall rules of the machine itself do not change.
# To apply changed settings: docker rm -f nexusmart-agent, then up.sh node2. The volumes keep the images and the identity of the node.
set -eu
if docker start nexusmart-agent >/dev/null 2>&1; then echo "agent: already here"; exit; fi
# iptables: the server announces its container address, which only exists on its own machine. The first rule is for k3s itself,
# the second one for pods that call the Kubernetes API; it must come before the rules of kube-proxy.
docker run -d --name nexusmart-agent --hostname nexusmart-node2 --privileged --memory 6g --cpus 4 --restart unless-stopped \
  --tmpfs /run --tmpfs /var/run -v nexusmart-agent-node:/etc/rancher/node -v nexusmart-agent-data:/var/lib/rancher/k3s -v nexusmart-agent-kubelet:/var/lib/kubelet \
  -e K3S_TOKEN -e K3S_URL="https://$LAN:6443" -e LAN -e SERVER -e ME -p "$ME:51820:51820/udp" -p "$ME:10250:10250" \
  --entrypoint sh rancher/k3s:v1.37.2-k3s1 -c '
    iptables -t nat -A OUTPUT -d "$SERVER" -p tcp --dport 6443 -j DNAT --to-destination "$LAN:6443"
    (until iptables -t nat -S PREROUTING | grep -q KUBE-SERVICES; do sleep 2; done
     iptables -t nat -I PREROUTING -d 10.43.0.1 -p tcp --dport 443 -j DNAT --to-destination "$LAN:6443") &
    exec k3s agent --node-external-ip "$ME" --node-label nexusmart.io/remote=true --node-taint nexusmart.io/remote=true:NoSchedule' >/dev/null
echo "agent: started"
