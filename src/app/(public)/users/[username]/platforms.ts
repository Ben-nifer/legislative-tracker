import { Twitter, Linkedin, Facebook, Instagram, Globe, Link as LinkIcon } from 'lucide-react'

// Profile link platforms. Shown in ink with the platform's icon; no brand
// colors (they fail contrast on the light theme).
export const PLATFORMS = [
  { key: 'twitter', label: 'Twitter / X', Icon: Twitter },
  { key: 'instagram', label: 'Instagram', Icon: Instagram },
  { key: 'linkedin', label: 'LinkedIn', Icon: Linkedin },
  { key: 'facebook', label: 'Facebook', Icon: Facebook },
  { key: 'substack', label: 'Substack', Icon: LinkIcon },
  { key: 'website', label: 'Website', Icon: Globe },
]
