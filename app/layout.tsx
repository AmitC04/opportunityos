import type { Metadata, Viewport } from 'next';
import './globals.css';
import type { ReactNode } from 'react';
export const metadata:Metadata={title:'OpportunityOS — Your personal tracker',description:'Officially verified exams, jobs, fellowships and application reminders.',applicationName:'OpportunityOS',appleWebApp:{capable:true,statusBarStyle:'black-translucent',title:'OpportunityOS'},formatDetection:{telephone:false}};
export const viewport:Viewport={themeColor:'#0b1220',width:'device-width',initialScale:1,viewportFit:'cover'};
export default function RootLayout({children}:{children:ReactNode}){return <html lang="en"><head><link rel="apple-touch-icon" href="/icon-192.png"/><meta name="mobile-web-app-capable" content="yes"/></head><body>{children}</body></html>;}
