"""Rebuild the StarStrike sample bank with NumPy, SciPy and ffmpeg."""
from pathlib import Path
import subprocess
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

rate = 32000
rng = np.random.default_rng(1937)
t = np.arange(rate * 2) / rate
tau = 2*np.pi

def env(decay, rise=.002):
    return (1-np.exp(-t/rise))*np.exp(-t/decay)

def osc(f):
    return tau*np.cumsum(f + t*0)/rate

def sweep(start, end, settle, decay, edge=0, ratio=1.6):
    phase = osc(end+(start-end)*np.exp(-t/settle))
    return np.sin(phase + edge*np.sin(phase*ratio)*np.exp(-t/(settle*1.6)))*env(decay)

def air(lo, hi, decay, rise=.002):
    filt = butter(3, [lo, hi], btype='bandpass', fs=rate, output='sos')
    x = sosfilt(filt, rng.normal(size=len(t)))
    return x/x.std()*env(decay, rise)

def delay(x, seconds):
    n = int(rate*seconds)
    return np.pad(x,(n,0))[:len(t)]

def chime(f):
    return sum(np.sin(osc(f*r))*env(.29/r,.006)/r for r in [1,2.003,3.98])

def chord(notes, gap):
    return sum(delay(chime(f), i*gap) for i,f in enumerate(notes))

def pad(detune):
    return sum(np.sin(osc(220*h*detune + .42*np.sin(tau*t*.6)))/h**1.6
               for h in range(1,9))*env(.68,.16)

# Two-second slots shared with StarAudio. Leave space for early reflections.
bank = [
    sweep(380,98,.024,.042,1.65)+.42*sweep(156,61,.029,.06)+.14*air(700,3200,.017),
    sweep(186,56,.033,.066,1.1)+.34*air(360,2800,.04)+delay(.42*sweep(410,140,.026,.052,2),.014),
    sweep(458,282,.077,.081,.98,2.01)+.43*sweep(468,282,.075,.095,.82,1.99)+.09*air(1900,5000,.046),
    sweep(185,46,.034,.109)+.52*air(95,920,.113)+.32*air(600,2200,.094,.065),
    sweep(318,164,.045,.056,1.83,2.51)+.16*air(1200,2300,.022),
    air(550,3200,.023)+.38*sweep(670,225,.018,.024,2.3),
    .86*air(52,280,.135)+.35*air(480,4300,.057)+sweep(158,43,.04,.15)+delay(.38*air(125,1450,.087),.061),
    sweep(147,35,.094,.34)+.72*air(45,370,.31)+.29*air(470,4100,.12)+delay(.6*air(90,610,.19),.17),
    sweep(158,51,.027,.102)+.26*air(600,4000,.009),
    .62*sweep(290,173,.019,.073)+.67*air(750,7800,.062)+delay(.3*air(400,2700,.082),.021),
    air(5400,12100,.024)+.12*air(2800,7400,.048),
    np.tanh(1.28*np.sin(osc(110))+.42*np.sin(osc(220))+.2*np.sin(osc(330)))*env(.102,.005),
    pad(.996)+pad(1.004),
    chime(440)*env(.32,.008),
    chord([293.66,440,587.33,739.99],.104),
    chord([440,659.25,880],.056)+.42*sweep(163,72,.07,.18),
    chord([783.99,1174.66],.015)*env(.07),
]
channels=[]
for i,x in enumerate(bank):
    dry=np.tanh(x*.92)
    sides=[]
    for side in [-1,1]:
        impulse=air(240,5600,.068,.012)
        impulse/=np.linalg.norm(impulse)
        reflections=fftconvolve(dry,impulse)[:len(t)]
        y=dry+reflections*(.23 if i>=12 else .095)
        if i in (1,2,3,12,13,14,15):
            y+=delay(dry,.031+side*.009)*.18
        sides.append(y)
    stereo=np.stack(sides,axis=1)
    stereo*=.84/np.abs(stereo).max()
    stereo*=np.clip((1.94-t)*12,0,1)[:,None]
    channels.append(stereo)
pcm=(np.concatenate(channels)*32767).astype('<i2')
target=Path(__file__).resolve().parents[1]/'assets'/'soundbank.mp3'
subprocess.run(['ffmpeg','-loglevel','error','-y','-f','s16le','-ar',str(rate),'-ac','2',
                '-i','pipe:0','-b:a','160k',str(target)],input=pcm.tobytes(),check=True)
