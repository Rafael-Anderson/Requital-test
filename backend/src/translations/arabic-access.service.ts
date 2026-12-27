import { Injectable } from '@nestjs/common';
import { FeaturesService } from '../features/features.service';
import { PlatformSwitchesService } from '../platform-switches/platform-switches.service';

// May this shop turn Arabic on? Only after a platform admin has approved our own Arabic
// texts, or has let this one shop in early. A shop that already sells in Arabic is never
// asked again.
@Injectable()
export class ArabicAccessService {
  constructor(
    private readonly switches: PlatformSwitchesService,
    private readonly features: FeaturesService,
  ) {}

  async forShop(shopId: number) {
    const [approved, early] = await Promise.all([
      this.switches.isOn('arabic_texts_approved'),
      this.features.isEnabled(shopId, 'arabic_early_access'),
    ]);
    return { approved, allowed: approved || early };
  }
}
