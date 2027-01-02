#import <AppKit/AppKit.h>
#include <stdbool.h>

// The compact meter must never activate the dictation process, even on click.
// Set NonactivatingPanel at construction. Changing it on an existing NSWindow
// does not provide NSPanel's activation semantics.
@interface TVMeterPanel : NSPanel
@end
@implementation TVMeterPanel
- (BOOL)canBecomeKeyWindow { return NO; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

static TVMeterPanel *meterPanel;
static NSWindow *meterOwner;
static NSView *meterContent;

void tv_hide_meter(void) {
    if (!meterOwner) return;
    [meterPanel orderOut:nil];
    [meterContent removeFromSuperview];
    meterOwner.contentView = meterContent;
    meterContent = nil;
    meterOwner = nil;
}

bool tv_show_meter(void *ptr) {
    NSWindow *owner = (__bridge NSWindow *)ptr;
    if (!owner || ![NSThread isMainThread]) return false;
    tv_hide_meter();
    if (!owner.contentView) return false;
    if (!meterPanel) {
        meterPanel = [[TVMeterPanel alloc] initWithContentRect:owner.frame
            styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
            backing:NSBackingStoreBuffered defer:NO];
        if (!meterPanel) return false;
        meterPanel.opaque = NO;
        meterPanel.backgroundColor = NSColor.clearColor;
        meterPanel.hasShadow = NO;
        meterPanel.hidesOnDeactivate = NO;
        meterPanel.becomesKeyOnlyIfNeeded = YES;
        meterPanel.movable = NO;
        meterPanel.animationBehavior = NSWindowAnimationBehaviorNone;
        meterPanel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
            NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorIgnoresCycle;
    }
    meterPanel.level = owner.level;
    [meterPanel setFrame:owner.frame display:NO];
    meterOwner = owner;
    meterContent = owner.contentView;
    owner.contentView = [[NSView alloc] initWithFrame:meterContent.frame];
    meterContent.frame = meterPanel.contentView.bounds;
    [meterPanel.contentView addSubview:meterContent];
    [meterPanel orderFrontRegardless];
    return true;
}
