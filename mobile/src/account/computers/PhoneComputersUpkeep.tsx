import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { removeHostAndCloseClient } from '../../host-catalog/host-removal-lifecycle'
import { useForgetHostClient } from '../../transport/connection/host-client-hooks'
import { phoneComputers } from './phone-computers'

/** Takes the computers a sign-in brought off the phone once that sign-in ended. Draws nothing. */
export function PhoneComputersUpkeep() {
  const queryClient = useQueryClient()
  const forgetHostClient = useForgetHostClient()
  useEffect(
    () =>
      phoneComputers.start((hostId) =>
        removeHostAndCloseClient(hostId, forgetHostClient, queryClient)
      ),
    [forgetHostClient, queryClient]
  )
  return null
}
