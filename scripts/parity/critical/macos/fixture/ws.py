def handshake(handler,folder):
    import base64, hashlib, json
    from threading import Thread
    key=handler.headers['Sec-WebSocket-Key']
    accept=base64.b64encode(hashlib.sha1((key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()
    handler.protocol_version="HTTP/1.1"
    handler.send_response_only(101,'Switching Protocols')
    for header,value in [('Upgrade','websocket'),('Connection','Upgrade'),('Sec-WebSocket-Accept',accept),('Sec-WebSocket-Protocol','wink.v2')]:
        handler.send_header(header,value)
    handler.end_headers()
    handler.close_connection=True
    sock=handler.connection.dup()
    # HTTPServer shuts down the connection after a handler returns. Keep this handler alive.
    with sock:
        handler.connection.settimeout(45)
        f=handler.rfile
        op,size=f.read(2)
        assert op==129 and 128<size<254
        mask=f.read(4)
        hello=json.loads(bytes(b^mask[i%4] for i,b in enumerate(f.read(size-128))))
        assert hello==dict(t="hello",after=0)
        data=b'{"t":"synced"}'
        with (folder/'events').open('a') as out:
            print(json.dumps(dict(stage=2,route="socket",method="GET",status=101,hello=0)),file=out)
        sock.sendall(bytes([129,len(data)])+data)
        f.read(1)
