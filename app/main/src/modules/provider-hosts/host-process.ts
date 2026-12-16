import type {HostCommand} from '@uz/contract/host'

export interface HostProcess {
  post(command: HostCommand): void
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the process boundary: HostMessageSchema parses it
  onMessage(listener: (message: unknown) => void): void
  /** Its exit code, as the operating system reports it. */
  onExit(listener: (code: number) => void): void
  kill(): void
}
