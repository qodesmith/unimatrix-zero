import type {ProviderId} from '@uz/contract/providers'

import {Store} from '@tanstack/react-store'
import {createContext, use} from 'react'

/** The Provider the "Sign in again" dialog is open for, if any. */
export type SignInAgainStore = Store<ProviderId | null>

export function createSignInAgainStore(): SignInAgainStore {
  return new Store<ProviderId | null>(null)
}

export const SignInAgainContext = createContext<SignInAgainStore | null>(null)

export function useSignInAgainStore() {
  const store = use(SignInAgainContext)

  if (!store) {
    throw new Error('Sign in again needs <ConnectionsProvider> above it')
  }

  return store
}
