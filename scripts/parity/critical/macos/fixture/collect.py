import os, sys, json, socket, hashlib, secrets, tempfile, subprocess, base64, time
from pathlib import Path
from http.server import HTTPServer,BaseHTTPRequestHandler
from urllib.parse import urlsplit,parse_qs

def digest(data):
    return hashlib.sha256(data).hexdigest()

def serve(folder, mode, phase, fd):
    port=socket.socket(fileno=fd)
    origin='http://127.0.0.1:'+str(port.getsockname()[1])
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def respond(self):
            nonlocal phase
            if phase==2 and (folder/"renew").exists(): phase=3
            url=urlsplit(self.path)
            if url.path.endswith('/socket'):
                sys.path.insert(0,str(Path(__file__).parent))
                from ws import handshake
                return handshake(self,folder)
            name=url.path.split('/')[-1]
            method=self.command
            body=self.rfile.read(int(self.headers.get('Content-Length',0)))
            code=200
            answer={}
            info={}
            drop=False
            tag='part'
            if url.path=='/peer/inbox':
                assert method=='GET'
                answer=(folder/'post').read_bytes()
                info=dict(hash=digest(answer))
            elif url.path in ('/peer/3','/peer/4'):
                assert method=='POST' and body
                with (folder/('receipt'+name)).open('xb') as f: f.write(body)
                info=dict(hash=digest(body),sequence=int(name))
                name='receipt'
                code,answer=204,b''
            elif mode in ('mediaExpired','mediaBadComplete') and name=='upload':
                assert phase==2 and method=='GET' and url.path.endswith('/'+'1'*32+'/upload')
                if mode=='mediaExpired':
                    code,answer=404,dict(error='unknown')
                else:
                    answer=dict(id='1'*32,parts=[origin+'/chunk/1',origin+'/chunk/2'],partSize=5242880)
            elif mode in ('mediaExpired','mediaBadComplete') and name=='files':
                assert phase in (1,3) and method=='POST'
                declaration=json.loads(body)
                assert declaration['mediaType']=='video' and declaration['recording'] is True
                info=dict(declared=declaration['size'])
                if phase==3: info['lateMs']=(time.time()-float((folder/'renew').read_text()))*1000
                (folder/f'declared{phase}').write_text(str(info['declared']))
                code=201
                answer=dict(expires=int(time.time()*1000)+3600000,id=str(phase)*32,parts=[origin+'/chunk/1',origin+'/chunk/2'],partSize=5242880)
            elif mode in ('mediaExpired','mediaBadComplete') and url.path.startswith('/chunk/'):
                assert method=='PUT' and name in ('1','2')
                with (folder/('chunk'+str(phase)+name)).open('xb') as f: f.write(body)
                tag='part'+name
                info=dict(hash=digest(body),size=len(body),index=int(name))
                drop=name=='2' and phase==1
                name='chunk'
            elif mode in ('mediaExpired','mediaBadComplete') and name=='complete':
                if phase==2:
                    assert mode=='mediaBadComplete' and url.path.endswith('/'+'1'*32+'/complete')
                    assert json.loads(body)['etags']==['part1','part2']
                    assert (folder/'chunk12').read_bytes()==(folder/'chunk22').read_bytes()
                    full=(folder/'chunk11').read_bytes()+(folder/'chunk22').read_bytes()
                    declared=int((folder/'declared1').read_text())
                    assert len(full)==declared
                    partial=folder/'incomplete'
                    partial.write_bytes(full[:-8193])
                    assert partial.stat().st_size != declared
                    info=dict(expected=declared,stored=partial.stat().st_size,error='bad_file')
                    code,answer=400,dict(error='bad_file')
                else:
                    code,answer=204,b''
                    assert phase==3 and url.path.endswith('/'+'3'*32+'/complete')
                    assert json.loads(body)['etags']==['part1','part2']
                    joined=(folder/'chunk31').read_bytes()+(folder/'chunk32').read_bytes()
                    assert len(joined)==int((folder/'declared3').read_text())
                    (folder/('blob-'+'3'*32)).write_bytes(joined)
                    info=dict(hash=digest(joined))
                    if os.getenv("DOUBLE")=="1":
                        blob=folder/('blob-'+'3'*32)
                        blob.write_bytes(joined[:-8193])
                        info=dict(expected=len(joined),stored=blob.stat().st_size,error='bad_file')
                        code,answer=400,dict(error='bad_file')
            elif name=='session':
                answer={'challenge':base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip('=')} if method=='GET' else {'token':secrets.token_hex(18),'expires':4102444800000,'state':'enrolled'}
            elif url.path=='/files/'+'3'*32:
                blob=folder/('blob-'+name)
                assert blob.is_file()
                if method=='GET':
                    answer=dict(url=origin+'/download/'+name,expires=int(time.time()*1000)+900000,mediaType='video',grouped=False)
                else:
                    assert method=='DELETE'
                    blob.unlink()
                    code,answer=204,b''
                name='lookup'
            elif method=='GET' and url.path.startswith('/download/'):
                assert name.isdecimal() and len(name)==32
                answer=(folder/('blob-'+name)).read_bytes()
                info=dict(hash=digest(answer))
                name='download'
            elif mode=='concurrent' and method=='POST' and name=='envelopes':
                flights=[json.loads(p.read_bytes()) for p in (folder/'sender').rglob('flight.json')]
                saved,=[f for f in flights if base64.b64decode(f['wire'])==body]
                task=saved['source']['id']
                previous=[json.loads(line) for line in (folder/'events').read_text().splitlines()]
                posts=[e for e in previous if e['route']=='envelopes']
                seen=[e for e in posts if e['task']==task]
                info=dict(task=task,hash=digest(body),at=time.time(),attempt=len(seen)+1)
                answer=dict(id=task)
                if seen:
                    assert len(seen)==1 and seen[0]['hash']==info['hash']
                    answer['expires']=int(time.time()*1000)+3600000
                elif posts:
                    time.sleep(2)
                info['expires']='expires' in answer
                code=201
            elif method=='POST' and name=='envelopes':
                p=folder/'post'
                if p.exists(): assert p.read_bytes()==body
                else:
                    assert body
                    p.write_bytes(body)
                    code=201
                info=dict(hash=digest(body),size=len(body))
                answer=dict(id=(folder/'id').read_text(),expires=int(time.time()*1000)+3600000)
                drop=mode.startswith('media') and phase<3
                (folder/'posted').touch()
            elif method=='GET' and name=='envelopes':
                after=int(parse_qs(url.query)['after'][0])
                ack=folder/'ack'
                rows=[3] if phase==(3 if mode in ('mediaExpired','mediaBadComplete') else 1) else ([4] if ack.exists() else [3,4])
                assert (folder/'ready').exists()
                info=dict(after=after,rows=rows)
                answer=dict(envelopes=[dict(n=n,envelope=base64.b64encode((folder/f'receipt{n}').read_bytes()).decode()) for n in rows])
            elif method=='POST' and name=='acks':
                n=json.loads(body)['upTo']
                cursor=json.loads((folder/'sender/device.json').read_bytes())['after']
                assert cursor==n
                info=dict(upTo=n,diskCursor=cursor)
                drop=(mode=='withoutAck' and phase==1)
                if not drop: (folder/'ack').write_text(str(n))
                code=204
                answer=b''
            else: raise ValueError(('unexpected request',method,name))
            if mode!='concurrent' and name=='envelopes' and method=='POST':
                journal,=(folder/'sender').rglob('flight.json')
                (folder/'snapshot').write_bytes(journal.read_bytes())
                saved=json.loads((folder/'snapshot').read_bytes())
                assert base64.b64decode(saved['wire'])==body
                assert saved['source']['id']==(folder/'id').read_text()
                info['journalMatchedBeforeAnswer']=True
            row=dict(stage=phase,route=name,method=method,status=code if not drop else None,cut=drop,**info)
            with (folder/'events').open('a') as out: print(json.dumps(row),file=out)
            if drop:
                self.close_connection=True
                return
            data=answer if isinstance(answer,bytes) else json.dumps(answer).encode()
            self.send_response(code)
            self.send_header('Content-Length',str(len(data)))
            self.send_header('ETag',tag)
            self.end_headers()
            self.wfile.write(data)
        do_GET=do_POST=do_PUT=do_DELETE=respond
    from http.server import ThreadingHTTPServer
    with ThreadingHTTPServer(port.getsockname(),Handler,bind_and_activate=False) as server:
        server.socket.close()
        server.socket=port
        server.timeout=45 if mode=="concurrent" else 20
        server.handle_timeout=lambda: sys.exit(2)
        while True: server.handle_request()

from contextlib import contextmanager

@contextmanager
def receiver(folder,port,mode,target):
    args=[str(Path.cwd()/'wink-local'/target),'receiver',str(Path.cwd()),str(folder),str(port),mode,'1']
    with subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as peer:
        try:
            peer.stdin.write(os.urandom(96))
            peer.stdin.close()
            yield peer
        finally:
            if peer.poll() is None: peer.kill()
            peer.wait()
            print(peer.stdout.read().decode(),flush=True)

def run(mode, target, out):
    assert mode in ('concurrent','withAck','withoutAck','mediaExpired','mediaBadComplete')
    with tempfile.TemporaryDirectory(dir=Path.cwd()/'wink-local') as tmp,socket.socket() as sock:
        folder=Path(tmp)
        sock.bind(('127.0.0.1',0))
        sock.listen(8)
        seeds=os.urandom(96)
        phases=1 if mode=="concurrent" else 2 if os.getenv("DOUBLE")=="1" else 3
        traces=[]
        with receiver(folder,sock.getsockname()[1],mode,target) as peer:
            for phase in [1,2,4][:phases]:
                with subprocess.Popen([sys.executable,'-IB',__file__,'serve',tmp,mode,str(phase),str(sock.fileno())],pass_fds=(sock.fileno(),)) as relay:
                    try:
                        cmd=[str(Path.cwd()/'wink-local'/target)]
                        args=cmd+['network',str(Path.cwd()),tmp,str(sock.getsockname()[1]),mode,str(phase)]
                        with subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as client:
                            try: log=client.communicate(seeds,timeout=300)[0].decode()
                            except subprocess.TimeoutExpired:
                                client.kill()
                                raise
                            print(log,flush=True)
                            events=[json.loads(line) for line in (folder/'events').read_text().splitlines()] if (folder/'events').exists() else []
                            print([e for e in events if e['stage']==phase],flush=True)
                            if client.returncode:
                                (out/(mode+'.failure.json')).write_text(json.dumps(dict(mode=mode,task=(folder/'id').read_text(),events=events,traces=traces,client=client.pid,relay=relay.pid,receiver=peer.pid,log=log.splitlines()),indent=2))
                            assert client.returncode==0 and f'PASS {mode} {phase}' in log
                            traces.append(dict(client=client.pid,relay=relay.pid,log=log.splitlines()))
                        assert relay.poll() is None
                    finally: relay.terminate()
            (out/'raw.json').write_text(json.dumps(dict(events=events,traces=traces)))
            if mode=="concurrent":
                return
            task=(folder/'id').read_text()
            for phase,t in zip([1,2,4],traces):
                assert [line.split()[1:4] for line in t['log'] if line.startswith('start ')]==[[mode,str(phase),task]]
            assert len([e for e in events if e['route']=='socket' and e['status']==101])==1
            assert 'connectedBeforeHand' in traces[1]['log']
            assert any(line.endswith('wakeSet true') for line in traces[1]['log'])
            assert [e['stage'] for e in events if e['route']=='files']==[1,3]
            assert [(e['stage'],e['index'],e['cut']) for e in events if e['route']=='chunk']==[(1,1,False),(1,2,True),(2,2,False),(3,1,False),(3,2,False)]
            assert all(e['lateMs']>=0 for e in events if e['route']=='files' and e['stage']==3)
            posts=[e for e in events if e['route']=='envelopes' and e['method']=='POST']
            if phases==2:
                assert not posts
                assert [(e['stage'],e['status'],e['expected']-e['stored']) for e in events if e['route']=='complete']==[(2,400,8193),(3,400,8193)]
                assert any(x.startswith("manualVerified ") for x in traces[-1]["log"])
                (out/(mode+'.json')).write_text(json.dumps(dict(receiver=peer.pid,task=task,events=events,traces=traces),indent=2))
                return
            assert len({p['hash'] for p in posts})==1
            assert len({t['relay'] for t in traces})==len({t['client'] for t in traces})==phases
            assert all(p['journalMatchedBeforeAnswer'] for p in posts)
            assert [e['stage'] for e in events if e['route']=='session' and e['method']=='POST']==[1,2,4]
            assert peer.wait(timeout=10)==0
            peerlog=peer.stdout.read().decode()
            print(peerlog)
            assert 'PASS receiver '+task in peerlog
            assert len({peer.pid,*[t[k] for t in traces for k in ('client','relay')]})==1+2*phases
            assert [e['hash'] for e in events if e['route']=='inbox']==[posts[0]['hash']]
            assert [e['sequence'] for e in events if e['route']=='receipt']==[3,4]
            if mode in ('mediaExpired','mediaBadComplete'):
                chunks=[e for e in events if e['route']=='chunk']
                if mode=='mediaBadComplete':
                    assert chunks[2]['stage']==2 and chunks[2]['index']==2 and not chunks[2]['cut']
                    assert chunks[2]['hash']==chunks[1]['hash']
                    chunks.pop(2)
                    failed,=[e for e in events if e['route']=='complete' and e['stage']==2]
                    assert failed['status']==400 and failed['expected']==failed['stored']+8193
                assert [(e['stage'],e['index'],e['cut']) for e in chunks]==[(1,1,False),(1,2,True),(3,1,False),(3,2,False)]
                assert chunks[0]['size']==5242880 and len({e['hash'] for e in chunks})==4
                assert [(e['stage'],e['status']) for e in events if e['route']=='upload']==[(2,404 if mode=='mediaExpired' else 200)]
                assert [e['stage'] for e in events if e['route']=='files']==[1,3]
                assert [e['stage'] for e in events if e['route'] in ('complete','download') and e['status']!=400]==[3,3]
                assert len({e['hash'] for e in events if e['route'] in ('complete','download') and e['status']!=400})==1
                assert [(e['stage'],e['status']) for e in posts]==[(3,201)]
                assert 'matched large.mp4' in peerlog
                assert [(e['method'],e['status']) for e in events if e['route']=='lookup']==[('GET',200),('DELETE',204)]
                assert not list(folder.glob('blob-*'))
            assert [p['status'] for p in posts]==[201]
            assert [(e['after'],e['rows']) for e in events if 'rows' in e]==[(0,[3]),(3,[4] if mode in ('withAck','wsAck','mediaExpired','mediaBadComplete') else [3,4])]
            assert [e['upTo'] for e in events if 'upTo' in e and e['status']==204]==([3,4] if mode!='withoutAck' else [4])
            assert (folder/'ack').read_text()=='4'
        (out/(mode+'.json')).write_text(json.dumps(dict(receiver=peer.pid,peerlog=peerlog,mode=mode,target=target,task=task,events=events,traces=traces),indent=2))
if __name__=='__main__':
    if sys.argv[1]=='serve':
        serve(Path(sys.argv[2]),sys.argv[3],int(sys.argv[4]),int(sys.argv[5]))
    else:
        for mode in sys.argv[3:]:
            run(mode,sys.argv[1],Path(sys.argv[2]))
