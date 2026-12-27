import type { CellConfig, TokenSet } from '../types/cell';

export interface SignInOptions {
  promptLogin?: boolean;
  maxAgeZero?: boolean;
  persist?: boolean;
}

export interface AuthAdapter {
  signIn(cell: CellConfig, opts?: SignInOptions): Promise<TokenSet | null>;
  stepUp(cell: CellConfig): Promise<TokenSet | null>;
  stepUpWeb?(opts?: { requirePasskey?: boolean; returnPath?: string }): Promise<'completed' | 'redirected' | 'blocked'>;
  signOut(cell: CellConfig): Promise<void>;
  getValidAccessToken(cell: CellConfig, forceRefresh?: boolean): Promise<string | null>;
  getDevBypassToken(cell: CellConfig): string | null;
  saveTokens?(cell: CellConfig, tokens: TokenSet): Promise<void>;
}

export declare const authAdapter: AuthAdapter;
