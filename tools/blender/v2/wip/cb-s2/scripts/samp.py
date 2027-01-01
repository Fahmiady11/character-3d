import struct,subprocess,sys
def avg(img,x,y,w,h):
    subprocess.run(["sips","-c",str(h),str(w),"--cropOffset",str(y),str(x),img,"-s","format","bmp","--out","p.bmp"],capture_output=True)
    d=open("p.bmp","rb").read(); off=struct.unpack_from("<I",d,10)[0]; W,H=struct.unpack_from("<ii",d,18); bpp=struct.unpack_from("<H",d,28)[0]//8
    row=(W*bpp+3)&~3; s=[0,0,0]; n=0
    for j in range(abs(H)):
        for i in range(W):
            p=off+j*row+i*bpp; b,g,r=d[p],d[p+1],d[p+2]; s[0]+=r;s[1]+=g;s[2]+=b;n+=1
    return "#%02x%02x%02x"%tuple(round(v/n) for v in s)
img=sys.argv[1]
for name,x,y,w,h in [(a.split(":")[0],*map(int,a.split(":")[1].split(","))) for a in sys.argv[2:]]:
    print(name,avg(img,x,y,w,h))
