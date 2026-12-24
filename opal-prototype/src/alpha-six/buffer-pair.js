// Both sources are scheduled against one AudioContext clock. Switching never
// restarts, seeks, or changes the playback rate of either source.
export class BufferPair {
  constructor(ctx) {
    this.ctx=ctx; this.buffers=[]; this.sources=[]; this.positionMs=0; this.running=false;
    this.nodes=[0,1].map(()=>({gain:ctx.createGain()}));
    this.nodes.forEach(({gain})=>{gain.gain.value=0;gain.connect(ctx.destination);});
  }
  async load(urls, signal) {
    this.buffers=await Promise.all(urls.map(async url=>{
      const response=await fetch(url,{signal});
      if(!response.ok) throw new Error('Could not read this audio version.');
      return this.ctx.decodeAudioData(await response.arrayBuffer());
    }));
  }
  position() {
    let ms=this.positionMs+(this.running?Math.max(0,this.ctx.currentTime-this.startedAt)*1000:0);
    if(this.loop && ms>=this.loop.end) ms=this.loop.start+(ms-this.loop.end)%(this.loop.end-this.loop.start);
    return ms;
  }
  stop() {
    this.positionMs=this.position();this.running=false;
    this.sources.forEach(source=>{source.stop();source.disconnect();});this.sources=[];
  }
  configureLoop(start,end,offset) {
    this.positionMs=this.position();this.startedAt=this.ctx.currentTime;
    this.loop=end>start?{start,end}:null;
    this.sources.forEach((source,i)=>{source.loop=!!this.loop;if(this.loop){source.loopStart=(start+(i?offset:0))/1000;source.loopEnd=(end+(i?offset:0))/1000;}});
  }
  start(ms,offset,loop) {
    this.stop();this.loop=loop;this.positionMs=ms;this.startedAt=this.ctx.currentTime+.025;
    this.sources=this.buffers.map((buffer,i)=>{
      const source=this.ctx.createBufferSource();source.buffer=buffer;source.connect(this.nodes[i].gain);
      if(loop){source.loop=true;source.loopStart=(loop.start+(i?offset:0))/1000;source.loopEnd=(loop.end+(i?offset:0))/1000;}
      source.start(this.startedAt,Math.max(0,(ms+(i?offset:0))/1000));return source;
    });this.running=true;
  }
  close() {this.stop();return this.ctx.close();}
}
