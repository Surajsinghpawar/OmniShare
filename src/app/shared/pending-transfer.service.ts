import { Injectable } from '@angular/core';

export interface PendingTransferPayload {
  readonly file?: File;
  readonly noteText?: string;
  readonly noteFilename?: string;
}

@Injectable({ providedIn: 'root' })
export class PendingTransferService {
  private pending: PendingTransferPayload | null = null;

  set(payload: PendingTransferPayload): void {
    this.pending = payload;
  }

  consume(): PendingTransferPayload | null {
    const value = this.pending;
    this.pending = null;
    return value;
  }
}
