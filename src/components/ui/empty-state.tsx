import type { ComponentType, ReactNode } from 'react'

interface EmptyStateProps {
  icon: ComponentType<{ size?: number; className?: string }>
  title: string
  description?: string
  children?: ReactNode
}

export function EmptyState({ icon: IconComponent, title, description, children }: EmptyStateProps) {
  return (
    <div className="px-4 sm:px-6 py-16 sm:py-20 text-center space-y-4 max-w-md mx-auto">
      <div className="flex justify-center">
        <IconComponent size={34} className="text-primary/80" />
      </div>
      <div className="space-y-1.5">
        <p className="font-serif text-xl font-semibold text-foreground">{title}</p>
        {description && (
          <p className="text-sm text-muted-foreground leading-relaxed">{description}</p>
        )}
      </div>
      {children && <div className="pt-2">{children}</div>}
    </div>
  )
}
