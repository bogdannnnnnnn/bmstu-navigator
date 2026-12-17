#!/usr/bin/env python3
"""Stack upper/lower corridor wall strips of a sheet with a coordinate grid."""
import os, sys
from PIL import Image, ImageDraw, ImageFont
ROOT=os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))
def strip(level, out, yU=(560,730), yL=(860,1020), scale=0.46, step=50, xr=None):
    im=Image.open(os.path.join(ROOT,'navigator','public','atlas',f'{level}.webp')).convert('RGB')
    W,H=im.size
    x0,x1=xr if xr else (0,W)
    font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',11)
    parts=[]
    for (y0,y1),tag in [(yU,'U'),(yL,'L')]:
        y0=max(0,y0); y1=min(H,y1)
        c=im.crop((x0,y0,x1,y1)).resize((int((x1-x0)*scale),int((y1-y0)*scale)),Image.LANCZOS)
        d=ImageDraw.Draw(c,'RGBA')
        gx=(x0//step)*step
        while gx<=x1:
            if gx>=x0:
                px=(gx-x0)*scale
                col=(255,0,0,90) if gx%100==0 else (255,120,120,50)
                d.line([(px,0),(px,c.height)],fill=col,width=1)
                if gx%100==0:
                    d.text((px+1,1),str(gx),fill=(190,0,0,255),font=font)
                    d.text((px+1,c.height-13),str(gx),fill=(190,0,0,255),font=font)
            gx+=step
        d.rectangle([0,0,c.width-1,c.height-1],outline=(0,0,0))
        d.text((3,c.height//2-6),tag,fill=(0,0,255,255),font=font)
        parts.append(c)
    sh=Image.new('RGB',(parts[0].width, parts[0].height+parts[1].height+4),'white')
    sh.paste(parts[0],(0,0)); sh.paste(parts[1],(0,parts[0].height+4))
    sh.save(out,quality=90)
    return out
if __name__=='__main__':
    lid=int(sys.argv[1]); out=sys.argv[2]
    yU=tuple(map(int,sys.argv[3].split(','))) if len(sys.argv)>3 else (560,730)
    yL=tuple(map(int,sys.argv[4].split(','))) if len(sys.argv)>4 else (860,1020)
    print(strip(lid,out,yU,yL))
