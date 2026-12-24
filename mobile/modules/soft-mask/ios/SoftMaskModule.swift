import ExpoModulesCore

public class SoftMaskModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SoftMask")

    View(SoftMaskView.self) {
      Prop("from") { (view: SoftMaskView, from: Double) in
        view.from = from
      }
      Prop("to") { (view: SoftMaskView, to: Double) in
        view.to = to
      }
    }
  }
}

/// The children sit in a view of their own: React Native clears the mask of the views it lays out.
class SoftMaskView: ExpoView {
  private let content = UIView()
  private let gradient = CAGradientLayer()

  var from = 0.0 {
    didSet { updateStops() }
  }
  var to = 1.0 {
    didSet { updateStops() }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    gradient.colors = [UIColor.clear.cgColor, UIColor.black.cgColor]
    content.layer.mask = gradient
    addSubview(content)
    updateStops()
  }

  private func updateStops() {
    withoutAnimation { gradient.locations = [NSNumber(value: from), NSNumber(value: to)] }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    content.frame = bounds
    withoutAnimation { gradient.frame = bounds }
  }

  private func withoutAnimation(_ change: () -> Void) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    change()
    CATransaction.commit()
  }

  override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
    content.insertSubview(childComponentView, at: index)
  }

  override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
    childComponentView.removeFromSuperview()
  }
}
