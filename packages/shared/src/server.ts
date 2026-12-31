export interface NativeApiInfo {
  supportedMajorVersions: number[]
}

export interface ServerInfoResponse {
  service: 'miusk'
  nativeApi: NativeApiInfo
}
