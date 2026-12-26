import ChevronLeftIcon from '~icons/material-symbols/chevron-left-rounded'
import ChevronRightIcon from '~icons/material-symbols/chevron-right-rounded'
import { Button } from '@/components/ui/button'

interface PaginationBarProps {
  total: number
  limit: number
  page: number
  onPageChange: (page: number) => void
}

export function PaginationBar({
  total,
  limit,
  page,
  onPageChange,
}: PaginationBarProps) {
  if (total <= limit) return null
  const totalPages = Math.max(1, Math.ceil(total / limit))
  const safePage = Math.min(Math.max(page, 1), totalPages)

  return (
    <nav
      aria-label="分页导航"
      className="flex items-center justify-between gap-2 pt-2"
    >
      <span className="text-muted-foreground text-xs tabular-nums">
        共 {total.toLocaleString('zh-CN')} 条 · 第 {safePage} / {totalPages} 页
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          aria-label="上一页"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          size="sm"
          type="button"
          variant="secondary"
        >
          <ChevronLeftIcon aria-hidden="true" />
          <span className="hidden sm:inline">上一页</span>
        </Button>
        <Button
          aria-label="下一页"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          size="sm"
          type="button"
          variant="secondary"
        >
          <span className="hidden sm:inline">下一页</span>
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
    </nav>
  )
}
