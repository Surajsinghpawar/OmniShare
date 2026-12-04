import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', redirectTo: 'optical', pathMatch: 'full' },
  {
    path: 'optical',
    loadComponent: () => import('./optical-share/optical-share').then(m => m.OpticalShare),
  },
  {
    path: 'channels',
    loadComponent: () => import('./channels/channels').then(m => m.ShareChannels),
  },
  { path: '**', redirectTo: 'optical' },
];
