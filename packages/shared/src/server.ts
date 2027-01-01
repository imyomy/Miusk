export interface NativeApiInfo {
  supportedMajorVersions: number[]
}

export interface ServerInfoResponse {
  service: 'miusk'
  nativeApi: NativeApiInfo
}

export type ProbeUnsupportedReason =
  | 'missing-probe'
  | 'not-miusk'
  | 'redirect'
  | 'invalid-response'

export type ProbeServerResult =
  | {
      status: 'compatible'
      baseUrl: string
      apiMajorVersion: number
      info: ServerInfoResponse
    }
  | {
      status: 'incompatible'
      baseUrl: string
      supportedClientMajorVersions: number[]
      supportedServerMajorVersions: number[]
      info: ServerInfoResponse
    }
  | {
      status: 'unsupported'
      baseUrl: string
      reason: ProbeUnsupportedReason
      httpStatus?: number
    }
  | {
      status: 'network-error'
      baseUrl: string
      message: string
    }
