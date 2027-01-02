// Small dependency-free fixed QR Version 5-L byte-mode encoder (max 106 bytes).
// URLs exceeding the capacity get a normal bracket link, never a third-party QR request.
function mul(a,b){let z=0;for(let i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11d);z^=((b>>>i)&1)*a}return z}
function ecc(data,n){
 const g=Array(n).fill(0);g[n-1]=1;let root=1;
 for(let i=0;i<n;i++){for(let j=0;j<n;j++){g[j]=mul(g[j],root);if(j+1<n)g[j]^=g[j+1]}root=mul(root,2)}
 const r=Array(n).fill(0);
 for(const b of data){let f=b^r.shift();r.push(0);for(let j=0;j<n;j++)r[j]^=mul(g[j],f)}
 return r;
}
export function qrMatrix(url){
 const bytes=new TextEncoder().encode(url);if(bytes.length>106)return null;
 const bits=[],append=(v,n)=>{for(let i=n-1;i>=0;i--)bits.push((v>>>i)&1)};
 append(4,4);append(bytes.length,8);for(const b of bytes)append(b,8);
 append(0,Math.min(4,864-bits.length));while(bits.length%8)bits.push(0);
 const data=[];for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((a,b)=>(a<<1)|b,0));
 for(let pad=0;data.length<108;pad++)data.push(pad%2===0?236:17);
 const words=[...data,...ecc(data,26)],size=37,m=Array.from({length:size},()=>Array(size).fill(false)),f=m.map(r=>r.slice());
 const set=(x,y,b)=>{if(x>=0&&y>=0&&x<size&&y<size){m[y][x]=!!b;f[y][x]=true}};
 for(let i=0;i<size;i++){set(6,i,i%2===0);set(i,6,i%2===0)}
 for(const [cx,cy] of [[3,3],[size-4,3],[3,size-4]]){
  for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const d=Math.max(Math.abs(dx),Math.abs(dy));set(cx+dx,cy+dy,d!==2&&d!==4)}
 }
 for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(30+dx,30+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
 const format=0x77c4,bit=i=>(format>>>i)&1;
 for(let i=0;i<=5;i++)set(8,i,bit(i));set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));
 for(let i=9;i<15;i++)set(14-i,8,bit(i));
 for(let i=0;i<8;i++)set(size-1-i,8,bit(i));
 for(let i=8;i<15;i++)set(8,size-15+i,bit(i));set(8,size-8,1);
 let idx=0;
 for(let right=size-1;right>=1;right-=2){
  if(right===6)right=5;
  for(let v=0;v<size;v++){const y=((right+1)&2)===0?size-1-v:v;
   for(let j=0;j<2;j++){const x=right-j;if(!f[y][x]){
    const b=idx<words.length*8?((words[idx>>>3]>>>(7-(idx&7)))&1):0;
    m[y][x]=!!(b^((x+y)%2===0?1:0));idx++;
   }}
  }
 }
 if(idx!==1079)throw Error('QR mapping'); // 134 codewords plus 7 remainder bits.
 return m;
}
export function qrSvg(url){
 const m=qrMatrix(url);if(!m)return null;
 let path='';for(let y=0;y<m.length;y++)for(let x=0;x<m.length;x++)if(m[y][x])path+='M'+(x+4)+' '+(y+4)+'h1v1h-1z';
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45" shape-rendering="crispEdges"><rect width="45" height="45" fill="white"/><path d="'+path+'" fill="black"/></svg>';
}
