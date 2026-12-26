import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { useFavorites } from './use-favorites'

export function FavoritesError({
  error, refetch, isFetching,
}: Pick<ReturnType<typeof useFavorites>, 'error' | 'refetch' | 'isFetching'>) {
  return (
    <Alert variant="error">
      <ErrorIcon aria-hidden="true" />
      <AlertTitle>收藏加载失败</AlertTitle>
      {error?.message && !['加载失败', '收藏加载失败'].includes(error.message) && (
        <AlertDescription>{error.message}</AlertDescription>
      )}
      <AlertAction>
        <Button loading={isFetching} onClick={() => void refetch()} size="sm" variant="secondary">
          重试
        </Button>
      </AlertAction>
    </Alert>
  )
}
