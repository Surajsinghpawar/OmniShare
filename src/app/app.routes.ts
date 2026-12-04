import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', redirectTo: 'optical', pathMatch: 'full' },
  {
    path: 'optical',
    loadComponent: () => import('./optical-share/optical-share').then(m => m.OpticalShare),
  },
  {
    path: 'webrtc',
    loadComponent: () => import('./webrtc-share/webrtc-share').then(m => m.WebrtcShare),
  },
  {
    path: 'local-drop',
    loadComponent: () => import('./local-drop/local-drop').then(m => m.LocalDrop),
  },
  {
    path: 'audio',
    loadComponent: () => import('./audio-drop/audio-drop').then(m => m.AudioDrop),
  },
  {
    path: 'channels',
    loadComponent: () => import('./channels/channels').then(m => m.ShareChannels),
  },
  { path: '**', redirectTo: 'optical' },
];
