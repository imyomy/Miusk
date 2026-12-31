import type { UserProfileResponse } from '@miusk/shared'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { useImage } from '@/api/use-image'
import { getUserInitials } from '@/lib/format'

interface UserAvatarProps {
  user: UserProfileResponse
  className?: string
  preview?: string
}

export function UserAvatar({ user, className, preview }: UserAvatarProps) {
  const image = useImage(!preview && (user.hasAvatar || user.email)
    ? { kind: 'avatar', id: user.id, version: user.updatedAt }
    : null)
  const src = preview ?? image.url

  return (
    <Avatar className={className}>
      {src && (
        <AvatarImage
          alt=""
          key={src}
          onError={preview ? undefined : image.onError}
          src={src}
        />
      )}
      <AvatarFallback className="bg-primary/12 text-foreground">
        {getUserInitials(user.displayName, user.username)}
      </AvatarFallback>
    </Avatar>
  )
}
