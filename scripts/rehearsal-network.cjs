// Test-process guard, not a VM or a firewall. Node HTTP, fetch and webhooks
// may talk to ephemeral loopback servers. Never bind a test endpoint to LAN.
const net = require('node:net');
const local = host => ['localhost','127.0.0.1','::1'].includes(host);
const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function(first,...rest) {
  if (typeof first === 'object' && first?.port===0) {
    return originalListen.call(this,{...first,host:'127.0.0.1'},...rest);
  }
  if (first!==0) throw Error('Sandbox requires a temporary loopback port');
  if(typeof rest[0]==='string') rest.shift();
  return originalListen.call(this,0,'127.0.0.1',...rest);
};
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  const first=Array.isArray(args[0]) ? args[0][0] : args[0];
  const options=typeof first==='object' ? first : {host:args[1],port:first};
  if (!options?.port || !local(options.host??'localhost') || options.path) {
    throw Error('Sandbox refused a non-loopback connection');
  }
  return originalConnect.apply(this,args);
};
