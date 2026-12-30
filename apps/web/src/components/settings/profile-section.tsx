import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { formatAuthError } from '@miusk/shared'
import type { UserProfileResponse } from '@miusk/shared'
import AlertCircleIcon from '~icons/material-symbols/error-outline-rounded'
import AtSignIcon from '~icons/material-symbols/alternate-email-rounded'
import ChevronRightIcon from '~icons/material-symbols/chevron-right-rounded'
import MailIcon from '~icons/material-symbols/mail-outline-rounded'
import UserIcon from '~icons/material-symbols/person-outline-rounded'
import type { FormEvent } from 'react'
import { AvatarSetting } from './avatar-setting'
import { PageSection } from '@/components/layout/page-section'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Form } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  SegmentedList,
  SegmentedListActionItem,
  SegmentedListItem,
} from '@/components/ui/segmented-list'
import { toastManager } from '@/components/ui/toast'
import { formatClientError } from '@/lib/format'
import { useTaskLayer } from '@/hooks/task-history'
import { useEditorGuard } from '@/hooks/use-editor-guard'
import { updateProfileFn } from '@/server/auth.functions'

interface ProfileSectionProps {
  user: UserProfileResponse
}

export function ProfileSection({ user }: ProfileSectionProps) {
  const router = useRouter()
  const doUpdateProfile = useServerFn(updateProfileFn)

  const [nameLayer, setNameLayer] = useTaskLayer<string>('profile-name')
  const [nameDraft, setNameDraft] = useState(user.displayName)
  const [namePending, setNamePending] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)

  const [emailLayer, setEmailLayer] = useTaskLayer<string>('profile-email')
  const [emailDraft, setEmailDraft] = useState(user.email ?? '')
  const [emailPending, setEmailPending] = useState(false)
  const [emailError, setEmailError] = useState<string | null>(null)

  const nameDialogOpen = nameLayer !== null
  const emailDialogOpen = emailLayer !== null

  const openNameDialog = () => {
    setNameDraft(user.displayName)
    setNameError(null)
    setNameLayer('open')
  }

  const openEmailDialog = () => {
    setEmailDraft(user.email ?? '')
    setEmailError(null)
    setEmailLayer('open')
  }

  const isNameDirty = nameDraft !== user.displayName
  const canSaveName = Boolean(nameDraft.trim()) && nameDraft.trim() !== user.displayName
  const isEmailDirty = emailDraft !== (user.email ?? '')
  const canSaveEmail = emailDraft.trim() !== (user.email ?? '')
  const nameGuard = useEditorGuard(() => setNameLayer(null), namePending, nameDialogOpen && isNameDirty)
  const emailGuard = useEditorGuard(() => setEmailLayer(null), emailPending, emailDialogOpen && isEmailDirty)

  useEffect(() => {
    if (nameDialogOpen) return
    setNameDraft(user.displayName)
    setNameError(null)
  }, [nameDialogOpen, user.displayName])

  useEffect(() => {
    if (emailDialogOpen) return
    setEmailDraft(user.email ?? '')
    setEmailError(null)
  }, [emailDialogOpen, user.email])

  const handleSaveName = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canSaveName) return
    setNameError(null)
    setNamePending(true)
    try {
      const result = await doUpdateProfile({
        data: { displayName: nameDraft.trim() },
      })
      if (!result.ok) {
        setNameError(formatAuthError(result.error))
        return
      }
      nameGuard.finish()
      toastManager.add({ title: '显示名称已更新', type: 'success' })
      await router.invalidate()
    } catch (error) {
      setNameError(formatClientError(error, '更新显示名称失败，请稍后重试'))
    } finally {
      setNamePending(false)
    }
  }

  const handleSaveEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canSaveEmail) return
    setEmailError(null)
    setEmailPending(true)
    try {
      const result = await doUpdateProfile({
        data: { email: emailDraft.trim() },
      })
      if (!result.ok) {
        setEmailError(formatAuthError(result.error))
        return
      }
      emailGuard.finish()
      toastManager.add({ title: '邮箱已更新', type: 'success' })
      await router.invalidate()
    } catch (error) {
      setEmailError(formatClientError(error, '更新邮箱失败，请稍后重试'))
    } finally {
      setEmailPending(false)
    }
  }

  return (
    <>
      <PageSection title="个人资料">
        <SegmentedList>
          <AvatarSetting user={user} />
          <SegmentedListItem
            description={<span className="font-mono">{user.username}</span>}
            icon={<AtSignIcon />}
            title="用户名"
          />
          <SegmentedListActionItem
            description={user.displayName}
            icon={<UserIcon />}
            onClick={openNameDialog}
            title="显示名称"
            trailing={<ChevronRightIcon aria-hidden="true" className="size-4" />}
          />
          <SegmentedListActionItem
            description={user.email ?? '未绑定'}
            icon={<MailIcon />}
            onClick={openEmailDialog}
            title="邮箱"
            trailing={<ChevronRightIcon aria-hidden="true" className="size-4" />}
          />
        </SegmentedList>
      </PageSection>

      {nameDialogOpen && (
      <Dialog onOpenChange={open => { if (!open) void nameGuard.cancel() }} open>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>修改显示名称</DialogTitle>
          </DialogHeader>
          <Form className="contents" onSubmit={handleSaveName}>
            <DialogPanel className="flex flex-col gap-4">
              {nameError && (
                <Alert variant="error">
                  <AlertCircleIcon aria-hidden="true" />
                  <AlertDescription>{nameError}</AlertDescription>
                </Alert>
              )}
              <Field>
                <FieldLabel htmlFor="profile-display-name">显示名称</FieldLabel>
                <Input
                  id="profile-display-name"
                  maxLength={64}
                  name="displayName"
                  onChange={(event) => setNameDraft(event.target.value)}
                  required
                  type="text"
                  value={nameDraft}
                />
              </Field>
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="ghost" />}>
                取消
              </DialogClose>
              <Button disabled={!canSaveName} loading={namePending} type="submit">
                保存
              </Button>
            </DialogFooter>
          </Form>
        </DialogPopup>
      </Dialog>
      )}
      {nameDialogOpen && nameGuard.prompt}

      {emailDialogOpen && (
      <Dialog onOpenChange={open => { if (!open) void emailGuard.cancel() }} open>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>修改邮箱</DialogTitle>
          </DialogHeader>
          <Form className="contents" onSubmit={handleSaveEmail}>
            <DialogPanel className="flex flex-col gap-4">
              {emailError && (
                <Alert variant="error">
                  <AlertCircleIcon aria-hidden="true" />
                  <AlertDescription>{emailError}</AlertDescription>
                </Alert>
              )}
              <Field>
                <FieldLabel htmlFor="profile-email">邮箱</FieldLabel>
                <Input
                  id="profile-email"
                  maxLength={255}
                  name="email"
                  onChange={(event) => setEmailDraft(event.target.value)}
                  placeholder="name@example.com"
                  type="email"
                  value={emailDraft}
                />
                <FieldDescription>留空并保存可清除邮箱绑定。</FieldDescription>
              </Field>
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="ghost" />}>
                取消
              </DialogClose>
              <Button
                disabled={!canSaveEmail}
                loading={emailPending}
                type="submit"
              >
                保存
              </Button>
            </DialogFooter>
          </Form>
        </DialogPopup>
      </Dialog>
      )}
      {emailDialogOpen && emailGuard.prompt}
    </>
  )
}
