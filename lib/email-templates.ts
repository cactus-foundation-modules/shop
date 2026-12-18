import type { EmailTemplateDef } from '@/lib/email/registry'

// The shop's emails, declared for core's single email editor (Settings >
// Emails). Core owns the copy overrides, the on/off switch, the wrapper design
// and the sending; this file is only the defaults and what may be merged in.
//
// These were previously rows in shp_email_templates, seeded by migration and
// edited on a Shop-only settings tab. Migration 014 lifts any wording an owner
// had already changed across to core's EmailTemplate table; the old table stays
// where it is, unread, rather than being dropped out from under a rollback.
//
// Keys must all start with `shop.` - core rejects a module claiming a key
// outside its own namespace, which is what stops two modules quietly fighting
// over the same email.
//
// {{reportIssueUrl}} is the order link with ?report=1 on it: it lands on the
// customer's own order page with the issue-report form already open, having
// carried that intent across the postcode gate on the way (see
// lib/order-link-intent.ts). It is offered only on the emails sent AFTER
// something has left the building - there is nothing to report on an order that
// has not been dispatched, and the form would open on a page that refuses it -
// and it is empty on a shop that has issue reports switched off, which takes
// the whole {{#if hasReportIssueUrl}} line with it.
//
// {{#if hasReviewRequest}} is for the completion email's "leave us a review"
// paragraph, which the defaults do not have - a shop writes its own, with its
// own review link. Wrap it in the flag and staff can switch it off on the order
// screen for an order that went badly; the rest of the email still goes. On for
// every order unless somebody says otherwise.

export const shopEmailTemplates: EmailTemplateDef[] = [
  {
    key: 'shop.order-confirmed',
    label: 'Order confirmed',
    subject: 'Your order {{orderNumber}} is confirmed',
    bodyHtml:
      "<p>Hi {{customerName}},</p><p>Thanks for your order <strong>{{orderNumber}}</strong> - we're getting it ready.</p>{{orderItems}}<p>Total: {{orderTotal}}</p>{{#if hasPreOrderItems}}<p>Pre-order notice: your order contains a pre-order item ({{preOrderItemName}}), expected to dispatch on or before {{preOrderDispatchDate}}.</p>{{/if}}<p>Shipping to: {{shippingAddress}}</p>{{#if hasCustomerReference}}<p>{{customerReferenceLabel}}: <strong>{{customerReference}}</strong></p>{{/if}}{{#if hasOrderUrl}}<p>Keep track of your order at <a href=\"{{orderUrl}}\">{{orderUrl}}</a></p>{{/if}}",
    mergeTags: ['customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'customerReference', 'customerReferenceLabel', 'preOrderItemName', 'preOrderDispatchDate', 'shopName', 'hasCustomerReference', 'hasPreOrderItems', 'orderUrl', 'hasOrderUrl', 'hasEstimatedDates'],
    // The item list is a table this module builds itself, photographs and
    // all, with every value escaped on the way in - see
    // lib/order-items-email.ts. As a plain value its markup would arrive as
    // visible angle brackets.
    rawTags: ['orderItems'],
    transactional: false,
  },
  {
    // The other half of the manual-payment pair below. A shopper who picks bank
    // transfer leaves the checkout owing money, and until this existed the only
    // place the account details appeared was the thank-you page - which nobody
    // is reading carefully, and nobody can find a week later. Transactional: it
    // is a request for payment, not marketing.
    //
    // The lead-time sentence is in the default wording on purpose. It is the
    // single most common misunderstanding on a bank transfer - the shopper
    // counts the days from when they ordered, the shop counts them from when
    // the money arrived - and an owner who does not want it can delete the line.
    key: 'shop.order-placed-unpaid',
    label: 'Order placed (payment still to come)',
    subject: 'Your order {{orderNumber}} - how to pay',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Thanks - we have your order <strong>{{orderNumber}}</strong>. It is not on its way yet: we start work on it once your payment reaches us.</p>{{orderItems}}<p>Total to pay: <strong>{{orderTotal}}</strong></p>{{#if hasPaymentInstructions}}<p><strong>How to pay by {{paymentMethod}}</strong></p><p>{{paymentInstructions}}</p><p>Please quote <strong>{{orderNumber}}</strong> as the reference, so we can match your payment to your order.</p>{{/if}}<p><strong>Delivery times start from the day your payment reaches us</strong>, not the day you ordered - so the sooner it lands, the sooner your order goes out.</p>{{#if hasPreOrderItems}}<p>Your order also contains a pre-order item ({{preOrderItemName}}), expected to dispatch on or before {{preOrderDispatchDate}}.</p>{{/if}}<p>Shipping to: {{shippingAddress}}</p><p>We will email you the moment your payment arrives.</p>{{#if hasCustomerReference}}<p>{{customerReferenceLabel}}: <strong>{{customerReference}}</strong></p>{{/if}}{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'paymentMethod', 'paymentInstructions', 'customerReference', 'customerReferenceLabel', 'preOrderItemName', 'preOrderDispatchDate', 'shopName', 'hasCustomerReference', 'hasPaymentInstructions', 'hasPreOrderItems', 'orderUrl', 'hasOrderUrl'],
    // Two lots of markup the sending code assembles itself. Bank details are
    // typed into a settings box over several lines and are useless run
    // together, so the sending code escapes them and puts the line breaks back;
    // the item list is the photographed table from lib/order-items-email.ts.
    // Both escape every value they print - nothing here is passed through from
    // a form untouched.
    rawTags: ['paymentInstructions', 'orderItems'],
    transactional: true,
  },
  {
    // The nudge staff send from the order screen when a bank transfer or cash
    // order is still unpaid. Not automatic: an owner presses the button once they
    // have looked at the bank account and found nothing. Says plainly that the
    // order is waiting, repeats how to pay and the reference to quote, and offers
    // a way out for someone who has already paid. Transactional: it concerns a
    // purchase the customer made.
    key: 'shop.payment-reminder',
    label: 'Payment reminder',
    subject: 'Reminder: payment for your order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>A quick reminder that we are still waiting for payment for your order <strong>{{orderNumber}}</strong>, placed on {{orderDate}}. We cannot start work on it until the payment reaches us.</p><p>Total to pay: <strong>{{orderTotal}}</strong></p>{{#if hasPaymentInstructions}}<p><strong>How to pay by {{paymentMethod}}</strong></p><p>{{paymentInstructions}}</p><p>Please quote <strong>{{orderNumber}}</strong> as the reference, so we can match your payment to your order.</p>{{/if}}<p>If you have already paid, thank you - it may simply not have reached us yet, and there is nothing more you need to do. If something has gone wrong or you would like to change your order, just reply to this email.</p>{{#if hasCustomerReference}}<p>{{customerReferenceLabel}}: <strong>{{customerReference}}</strong></p>{{/if}}{{#if hasOrderUrl}}<p>Your order is here: <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'orderDate', 'orderTotal', 'paymentMethod', 'paymentInstructions', 'customerReference', 'customerReferenceLabel', 'shopName', 'hasCustomerReference', 'hasPaymentInstructions', 'orderUrl', 'hasOrderUrl'],
    // Bank details are typed over several lines; the sending code escapes them
    // and restores the line breaks, as the order-placed email does.
    rawTags: ['paymentInstructions'],
    transactional: true,
  },
  {
    // A bank transfer or a cash payment is cleared by hand, sometimes days
    // after the order was placed, and until now the only thing the buyer got
    // at that moment was "your order is confirmed" - which they had already
    // been told at checkout. This one says the thing they are actually waiting
    // to hear. Transactional: it is the receipt for money that has moved.
    key: 'shop.payment-received',
    label: 'Payment received',
    subject: 'We have received your payment for order {{orderNumber}}',
    bodyHtml:
      "<p>Hi {{customerName}},</p><p>Your payment of <strong>{{orderTotal}}</strong> for order <strong>{{orderNumber}}</strong> has landed with us - thank you.</p>{{#if hasPaymentReference}}<p>Payment reference: {{paymentReference}}</p>{{/if}}{{orderItems}}{{#if hasPreOrderItems}}<p>Your order contains a pre-order item ({{preOrderItemName}}), expected to dispatch on or before {{preOrderDispatchDate}}.</p>{{/if}}<p>Shipping to: {{shippingAddress}}</p><p>We are getting it ready now and will be in touch when it is on its way.</p>{{#if hasCustomerReference}}<p>{{customerReferenceLabel}}: <strong>{{customerReference}}</strong></p>{{/if}}{{#if hasOrderUrl}}<p>Keep track of your order at <a href=\"{{orderUrl}}\">{{orderUrl}}</a></p>{{/if}}",
    mergeTags: ['customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'paymentMethod', 'paymentReference', 'customerReference', 'customerReferenceLabel', 'preOrderItemName', 'preOrderDispatchDate', 'shopName', 'hasCustomerReference', 'hasPaymentReference', 'hasPreOrderItems', 'orderUrl', 'hasOrderUrl', 'hasEstimatedDates'],
    // The item list is a table this module builds itself, photographs and
    // all, with every value escaped on the way in - see
    // lib/order-items-email.ts. As a plain value its markup would arrive as
    // visible angle brackets.
    rawTags: ['orderItems'],
    transactional: true,
  },
  {
    key: 'shop.status-processing',
    label: 'Order processing',
    subject: 'Your order {{orderNumber}} is being processed',
    bodyHtml: '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> is now being processed.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'customerReference', 'customerReferenceLabel', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['orderItems'],
    transactional: false,
  },
  {
    // The goods have been ordered in from the supplier. Moved to by the
    // purchasing module's announcement, not by a person - see
    // lib/purchase-order-sent-observer.ts.
    key: 'shop.status-preparing',
    label: 'Order being prepared',
    subject: 'We are preparing your order {{orderNumber}}',
    bodyHtml: '<p>Hi {{customerName}},</p><p>Good news - we have ordered in everything for <strong>{{orderNumber}}</strong> and it is now being prepared for dispatch.</p>{{orderItems}}<p>Shipping to: {{shippingAddress}}</p><p>We will email you again as soon as it is on its way.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'customerReference', 'customerReferenceLabel', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['orderItems'],
    transactional: false,
  },
  {
    // The whole order, out in one go. Carries everything a dispatch notice
    // wants: what is in it, where it is going, and the numbers to follow it
    // with. Those last two were passed to nobody before, so an owner who put
    // {{trackingNumber}} in their own wording got a blank line - a merge tag
    // nothing fills collapses to nothing rather than complaining.
    key: 'shop.status-shipped',
    label: 'Order shipped',
    subject: 'Your order {{orderNumber}} is on its way',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> is on its way.</p>{{orderItems}}{{#if hasCarrier}}<p>Sent with {{carrier}}.</p>{{/if}}{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}{{#if hasTracking}}<p>Tracking number: <strong>{{trackingNumber}}</strong></p>{{/if}}{{#if hasTrackingLinks}}{{trackingLinks}}{{/if}}{{#if hasDeliveryDay}}<p>Delivery is booked for <strong>{{deliveryWhen}}</strong>.</p>{{/if}}<p>Shipping to: {{shippingAddress}}</p>{{#if hasReportIssueUrl}}<p>Something not right when it arrives? <a href="{{reportIssueUrl}}">Tell us about it</a> and we will put it right.</p>{{/if}}{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'carrier', 'trackingNumber', 'trackingUrl', 'trackingLinks', 'hasCarrier', 'hasTracking', 'hasTrackingUrl', 'hasTrackingLinks', 'deliveryDay', 'deliveryWindow', 'deliveryWhen', 'hasDeliveryDay', 'hasDeliveryWindow', 'customerReference', 'customerReferenceLabel', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl', 'hasEstimatedDates'],
    // trackingLinks is one anchor per parcel, assembled in lib/order-status.ts
    // with the url and the number both escaped. {{trackingUrl}} is there for an
    // owner who wants a single plain link of their own, and is filled in only
    // when the order went out in one parcel - see dispatchDetails.
    rawTags: ['orderItems', 'trackingLinks'],
    transactional: false,
  },
  {
    key: 'shop.status-completed',
    label: 'Order completed',
    subject: 'Your order {{orderNumber}} is complete{{#if hasInstructions}} - instructions attached{{/if}}',
    bodyHtml: '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> is now complete. Thanks for shopping with us.</p>{{#if hasInstructions}}<p>We have attached the instructions for what you bought, so they are to hand when you need them:</p>{{instructionsList}}{{/if}}{{#if hasReportIssueUrl}}<p>Something not right with it? <a href="{{reportIssueUrl}}">Tell us about it</a> and we will put it right.</p>{{/if}}{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'customerReference', 'customerReferenceLabel', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl', 'hasReviewRequest', 'hasInstructions', 'hasNoInstructions', 'instructionsList'],
    // instructionsList is a list of the attached files' names, assembled and
    // escaped by whichever module attached them (shop.order-email-attachments).
    // hasInstructions / hasNoInstructions are given resting values in
    // lib/order-email-attachments.ts, so both read correctly on a shop with no
    // such module installed.
    rawTags: ['orderItems', 'instructionsList'],
    transactional: false,
  },
  {
    // One parcel in, more of the order still to come - either on its way in
    // another parcel or not yet dispatched. Sent once per parcel, off the
    // courier's own tracking (lib/delivered-email.ts). The instructions it
    // carries are for what was IN this parcel only; the all-delivered email
    // carries the full set once the last of it lands.
    key: 'shop.partial-delivered',
    label: 'Part of an order delivered',
    subject: 'Part of your order {{orderNumber}} has been delivered{{#if hasInstructions}} - instructions attached{{/if}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Part of your order <strong>{{orderNumber}}</strong> has been delivered{{#if hasDeliveredOn}} on {{deliveredOn}}{{/if}}{{#if hasSignedBy}}, signed for by {{signedBy}}{{/if}}.</p><p><strong>Delivered:</strong></p>{{deliveredItems}}{{#if hasStillToCome}}<p><strong>Still to come:</strong></p>{{stillToComeItems}}<p>We will let you know as each of those arrives.</p>{{/if}}{{#if hasInstructions}}<p>We have attached the instructions for what has arrived, so they are to hand when you need them:</p>{{instructionsList}}{{/if}}{{#if hasReportIssueUrl}}<p>Something not right with it? <a href="{{reportIssueUrl}}">Tell us about it</a> and we will put it right.</p>{{/if}}<p>Thanks for shopping with {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'deliveredItems', 'stillToComeItems', 'hasStillToCome', 'deliveredOn', 'hasDeliveredOn', 'signedBy', 'hasSignedBy', 'carrier', 'hasCarrier', 'trackingNumber', 'hasTracking', 'customerReference', 'customerReferenceLabel', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl', 'hasInstructions', 'hasNoInstructions', 'instructionsList'],
    // Both item lists are the table lib/order-items-email.ts builds, every
    // value escaped on the way in; instructionsList is built and escaped by
    // the module that attached the files (shop.order-email-attachments).
    rawTags: ['deliveredItems', 'stillToComeItems', 'instructionsList'],
    transactional: false,
  },
  {
    // The last of the order has arrived. On an order the courier finished off
    // this goes INSTEAD of "Order completed" - same moment, one email - and so
    // carries everything that one would have: the invoice, the instructions
    // and the review flag. "Order completed" still goes when staff complete an
    // order by hand. See completeOrderIfEveryParcelArrived.
    key: 'shop.order-delivered',
    label: 'Order delivered',
    subject: 'Your order {{orderNumber}} has been delivered{{#if hasInstructions}} - instructions attached{{/if}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Everything on your order <strong>{{orderNumber}}</strong> has now been delivered{{#if hasDeliveredOn}} - the last of it on {{deliveredOn}}{{/if}}{{#if hasSignedBy}}, signed for by {{signedBy}}{{/if}}. Thanks for shopping with us.</p>{{orderItems}}{{#if hasInstructions}}<p>We have attached the instructions for what you bought, so they are to hand when you need them:</p>{{instructionsList}}{{/if}}{{#if hasReportIssueUrl}}<p>Something not right with it? <a href="{{reportIssueUrl}}">Tell us about it</a> and we will put it right.</p>{{/if}}{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'deliveredOn', 'hasDeliveredOn', 'signedBy', 'hasSignedBy', 'customerReference', 'customerReferenceLabel', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl', 'hasReviewRequest', 'hasInstructions', 'hasNoInstructions', 'instructionsList'],
    rawTags: ['orderItems', 'instructionsList'],
    transactional: false,
  },
  {
    key: 'shop.status-cancelled',
    label: 'Order cancelled',
    subject: 'Your order {{orderNumber}} has been cancelled',
    bodyHtml: '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> has been cancelled.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'orderItems', 'orderTotal', 'shippingAddress', 'customerReference', 'customerReferenceLabel', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['orderItems'],
    transactional: false,
  },
  {
    key: 'shop.partial-shipped',
    label: 'Part of an order dispatched',
    subject: '{{#if hasOutstanding}}Part of your order {{orderNumber}} is on its way{{/if}}{{#if isFinalPart}}The last part of your order {{orderNumber}} is on its way{{/if}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p>{{#if hasOutstanding}}<p>Good news - part of your order <strong>{{orderNumber}}</strong> is on its way. The rest of it is still with us, and we will email you again as soon as it is dispatched.</p>{{/if}}{{#if isFinalPart}}<p>Good news - the last part of your order <strong>{{orderNumber}}</strong> is on its way. That is everything from this order now dispatched.</p>{{/if}}<p><strong>In this parcel:</strong></p>{{dispatchedItems}}{{#if hasOutstanding}}<p><strong>Still to come:</strong></p>{{outstandingItems}}{{/if}}{{#if hasCarrier}}<p>Sent with {{carrier}}.</p>{{/if}}{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}{{#if hasTracking}}<p>Tracking number: {{trackingNumber}}</p>{{/if}}{{#if hasTrackingUrl}}<p><a href="{{trackingUrl}}">Track your parcel</a></p>{{/if}}{{#if hasDeliveryDay}}<p>Delivery is booked for <strong>{{deliveryWhen}}</strong>.</p>{{/if}}<p>Parcels sent separately can arrive a day or two apart, so please do not worry if they turn up at different times.</p>{{#if hasReportIssueUrl}}<p>Something not right when it arrives? <a href="{{reportIssueUrl}}">Tell us about it</a> and we will put it right.</p>{{/if}}<p>Thanks for shopping with {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'dispatchedItems', 'outstandingItems', 'carrier', 'trackingNumber', 'trackingUrl', 'hasCarrier', 'hasTracking', 'hasTrackingUrl', 'hasOutstanding', 'isFinalPart', 'deliveryDay', 'deliveryWindow', 'deliveryWhen', 'hasDeliveryDay', 'hasDeliveryWindow', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl', 'hasEstimatedDates'],
    // The item list is a table this module builds itself, photographs and
    // all, with every value escaped on the way in - see
    // lib/order-items-email.ts. As a plain value its markup would arrive as
    // visible angle brackets.
    rawTags: ['dispatchedItems', 'outstandingItems'],
    transactional: false,
  },
  {
    // The second half of a dispatch on a courier that books deliveries in two
    // instalments: the parcel goes out on one day, and the four-hour window is
    // confirmed the evening before it arrives. The dispatch note cannot carry
    // the window because the window does not exist yet, and this is the email
    // people actually plan a morning around. See lib/delivery-slot-email.ts.
    key: 'shop.delivery-slot-confirmed',
    label: 'Delivery time confirmed',
    subject: 'Your delivery is booked in for {{deliveryDayWhen}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Good news - your delivery for order <strong>{{orderNumber}}</strong> is booked in for <strong>{{deliveryDay}}</strong>, {{deliveryWindow}}.</p>{{#if hasParcelItems}}<p><strong>Arriving:</strong></p>{{parcelItems}}{{/if}}{{#if hasCarrier}}<p>Coming with {{carrier}}.</p>{{/if}}{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}<p>Please make sure somebody is in to take it. If nobody is, the driver will have to bring it back and we will have to book it in all over again.</p>{{#if hasDepot}}<p>The depot delivering it is {{depotName}}. To talk to them on the day, call {{depotPhone}} with your tracking number to hand.</p>{{/if}}{{#if hasFaq}}<p><a href="{{faqUrl}}">Questions about your delivery</a> - what happens on the day, and what to do if the time does not suit.</p>{{/if}}<p>Thanks for shopping with {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'deliveryDay', 'deliveryDayWhen', 'deliveryWindow', 'deliverySlotStart', 'deliverySlotEnd', 'parcelItems', 'hasParcelItems', 'carrier', 'hasCarrier', 'depotName', 'depotPhone', 'hasDepot', 'faqUrl', 'hasFaq', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl'],
    // Same table the dispatch note uses, built by this module with every value
    // escaped on the way in. See lib/order-items-email.ts.
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // The day, booked onto a parcel that has already gone out, before the
    // courier has given a window for it. Its own message rather than the
    // window one with a blank where the time goes: a shop's wording for that
    // one is written around a time. Sent again if the day moves, and followed
    // by 'Delivery time confirmed' once the window is in. See
    // lib/delivery-slot-email.ts.
    key: 'shop.delivery-day-booked',
    label: 'Delivery day booked',
    subject: 'Your delivery is booked in for {{deliveryDayWhen}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Good news - your delivery for order <strong>{{orderNumber}}</strong> is booked in for <strong>{{deliveryDay}}</strong>.</p><p>We do not have a time for it yet. As soon as {{#if hasCarrier}}{{carrier}} gives{{/if}}{{#if noCarrier}}the courier gives{{/if}} us one, we will email you with it.</p>{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}{{#if hasParcelItems}}<p><strong>Arriving:</strong></p>{{parcelItems}}{{/if}}<p>Please make sure somebody is in to take it. If nobody is, the driver will have to bring it back and we will have to book it in all over again.</p>{{#if hasFaq}}<p><a href="{{faqUrl}}">Questions about your delivery</a> - what happens on the day, and what to do if it does not suit.</p>{{/if}}<p>Thanks for shopping with {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'deliveryDay', 'deliveryDayWhen', 'parcelItems', 'hasParcelItems', 'carrier', 'hasCarrier', 'noCarrier', 'faqUrl', 'hasFaq', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl'],
    // Same table the dispatch note uses, built by this module with every value
    // escaped on the way in. See lib/order-items-email.ts.
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // The courier moving a day it had booked, and we had told, to another day
    // still to come. Sent in place of a second 'Delivery day booked', which
    // put "booked in for Monday" and "booked in for Tuesday" side by side in
    // the customer's inbox with nothing to say which one stood. Not a delay:
    // the shop reports those itself, from the order screen. See
    // lib/delivery-slot-email.ts.
    key: 'shop.delivery-day-changed',
    label: 'Delivery day changed by the courier',
    subject: 'Your delivery day has changed to {{deliveryDayWhen}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>A quick heads-up: {{#if hasCarrier}}{{carrier}} have{{/if}}{{#if noCarrier}}the courier has{{/if}} moved the delivery for order <strong>{{orderNumber}}</strong> from {{previousDeliveryDay}} to <strong>{{deliveryDay}}</strong>.</p><p>Couriers shuffle their rounds about from time to time, so there is nothing you need to do, other than making sure somebody is in on the new day. Please ignore the earlier email that said {{previousDeliveryDay}}.</p><p>We do not have a time for it yet. As soon as {{#if hasCarrier}}{{carrier}} gives{{/if}}{{#if noCarrier}}the courier gives{{/if}} us one, we will email you with it.</p>{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}{{#if hasParcelItems}}<p><strong>Arriving:</strong></p>{{parcelItems}}{{/if}}<p>If nobody is in to take it, the driver will have to bring it back and we will have to book it in all over again.</p>{{#if hasFaq}}<p><a href="{{faqUrl}}">Questions about your delivery</a> - what happens on the day, and what to do if it does not suit.</p>{{/if}}<p>Thanks for shopping with {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'deliveryDay', 'deliveryDayWhen', 'previousDeliveryDay', 'hasOnTimeNewDay', 'parcelItems', 'hasParcelItems', 'carrier', 'hasCarrier', 'noCarrier', 'faqUrl', 'hasFaq', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl'],
    // Same table the dispatch note uses, built by this module with every value
    // escaped on the way in. See lib/order-items-email.ts.
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // The courier tried and could not deliver. Sent once per failed attempt,
    // off the courier's own tracking - see lib/failed-delivery-email.ts. Two
    // versions in one template, picked by flags: get in touch with the courier,
    // or wait because the courier will be in touch (the courier's "who books
    // the new day" setting, or staff saying so on the order). The courier's
    // chat and phone, from their settings, follow in both.
    // The courier's own reason is only given where the courier's settings say
    // so (showFailedReason), tidied by failedReason: it is written for drivers,
    // and "recipient not home" can read as an accusation.
    key: 'shop.delivery-failed',
    label: 'Delivery not possible',
    subject: 'We could not deliver your order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>We are sorry - {{carrier}} tried to deliver your order <strong>{{orderNumber}}</strong> but were not able to.</p>{{#if hasFailedReason}}<p>Reason given by {{carrier}}: {{failedReason}}</p>{{/if}}{{#if hasCourierWillContact}}<p>There is nothing you need to do. {{carrier}} will be in touch with you directly to arrange a new delivery day.</p>{{/if}}{{#if hasReachSooner}}<p>If you would rather speak to them yourself in the meantime, you can reach them here:</p>{{/if}}{{#if hasContactCourier}}<p>Please get in touch with {{carrier}} to arrange a new delivery day.</p>{{/if}}{{#if hasRebookChat}}<p><a href="{{rebookChatUrl}}">Chat to {{carrier}} online</a></p>{{/if}}{{#if hasRebookPhone}}<p>Call {{carrier}} on <a href="tel:{{rebookPhoneDial}}">{{rebookPhone}}</a></p>{{/if}}{{#if hasTrackingNumber}}<p>Your tracking number is <strong>{{trackingNumber}}</strong>, which {{carrier}} will ask for if you get in touch.</p>{{/if}}<p>Thanks for bearing with us - {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'carrier', 'trackingNumber', 'hasTrackingNumber', 'failedReason', 'hasFailedReason', 'rebookChatUrl', 'hasRebookChat', 'rebookPhone', 'rebookPhoneDial', 'hasRebookPhone', 'hasReachSooner', 'hasContactCourier', 'hasCourierWillContact', 'shopName', 'orderUrl', 'hasOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl'],
    transactional: false,
  },
  {
    // Staff have heard the van is behind: still trying today, and if it cannot
    // be today, a new day will follow. Sent from the order screen's "Report a
    // delay" - see lib/delivery-delay-email.ts. Nothing for the customer to do,
    // and it says so, because the question it heads off is "should I ring?".
    key: 'shop.delivery-running-late',
    label: 'Delivery running late today',
    subject: 'Your delivery today is running late',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>We are sorry - your delivery for order <strong>{{orderNumber}}</strong> is running late today.</p>{{#if hasDelayNote}}<p>{{delayNote}}</p>{{/if}}<p>We are still trying to get it to you today. If we cannot make it today, we will be in touch again with a new delivery date. There is nothing you need to do in the meantime.</p>{{#if hasParcelItems}}<p><strong>Arriving:</strong></p>{{parcelItems}}{{/if}}{{#if hasCarrier}}<p>Coming with {{carrier}}.</p>{{/if}}<p>Thanks for bearing with us - {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'delayNote', 'hasDelayNote', 'parcelItems', 'hasParcelItems', 'carrier', 'hasCarrier', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // The delivery will not happen on the day booked. Two versions in one
    // template, picked by flags: a new day is already known (hasNewDay, with
    // its window where there is one), or it is not (noNewDay) and a second
    // email, 'Delayed delivery: new date', follows when it is. Core's {{#if}}
    // neither nests nor has an else, hence the flat flags.
    key: 'shop.delivery-delayed',
    label: 'Delivery delayed',
    subject: '{{#if hasNewDay}}Your delivery has moved to {{deliveryDayWhen}}{{/if}}{{#if noNewDay}}Your delivery for order {{orderNumber}} is delayed{{/if}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>We are sorry - your delivery for order <strong>{{orderNumber}}</strong> has been delayed.</p>{{#if hasDelayNote}}<p>{{delayNote}}</p>{{/if}}{{#if hasNewDayOnly}}<p>It is now booked in for <strong>{{deliveryDay}}</strong>. We do not have a time for it yet, and will email you as soon as we do.</p>{{/if}}{{#if hasNewDayWindow}}<p>It is now booked in for <strong>{{deliveryDay}}</strong>, {{deliveryWindow}}.</p>{{/if}}{{#if noNewDay}}<p>We do not have a new delivery date yet. As soon as we do, we will email you with it - there is nothing you need to do in the meantime.</p>{{/if}}{{#if hasParcelItems}}<p><strong>In this delivery:</strong></p>{{parcelItems}}{{/if}}{{#if hasNewDay}}<p>Please make sure somebody is in to take it. If nobody is, the driver will have to bring it back and we will have to book it in all over again.</p>{{/if}}{{#if hasFaq}}<p><a href="{{faqUrl}}">Questions about your delivery</a> - what happens on the day, and what to do if it does not suit.</p>{{/if}}<p>Thanks for bearing with us - {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'delayNote', 'hasDelayNote', 'deliveryDay', 'deliveryDayWhen', 'deliveryWindow', 'hasNewDay', 'hasNewDayOnly', 'hasNewDayWindow', 'noNewDay', 'parcelItems', 'hasParcelItems', 'carrier', 'hasCarrier', 'faqUrl', 'hasFaq', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // The second half of a delay reported with no new day: the day, now that
    // there is one. Sent when staff give a delayed parcel its new date - see
    // lib/delivery-delay-email.ts. Carries the window where it came with the
    // day, and says one will follow where it did not.
    key: 'shop.delivery-new-date',
    label: 'Delayed delivery: new date',
    subject: 'A new delivery date for your order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Thanks for your patience. We now have a new delivery date for your order <strong>{{orderNumber}}</strong>.</p>{{#if hasNewDayOnly}}<p>It is booked in for <strong>{{deliveryDay}}</strong>. We do not have a time for it yet, and will email you as soon as we do.</p>{{/if}}{{#if hasNewDayWindow}}<p>It is booked in for <strong>{{deliveryDay}}</strong>, {{deliveryWindow}}.</p>{{/if}}{{#if hasParcelItems}}<p><strong>Arriving:</strong></p>{{parcelItems}}{{/if}}{{#if hasCarrier}}<p>Coming with {{carrier}}.</p>{{/if}}{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}<p>Please make sure somebody is in to take it. If nobody is, the driver will have to bring it back and we will have to book it in all over again.</p>{{#if hasFaq}}<p><a href="{{faqUrl}}">Questions about your delivery</a> - what happens on the day, and what to do if it does not suit.</p>{{/if}}<p>Thanks for shopping with {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'deliveryDay', 'deliveryDayWhen', 'deliveryWindow', 'hasNewDayOnly', 'hasNewDayWindow', 'parcelItems', 'hasParcelItems', 'carrier', 'hasCarrier', 'faqUrl', 'hasFaq', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // A delivery the customer was not in for, rebooked through "Report a
    // delay" with the reason set to a missed delivery (migration 082). The
    // same two versions as 'Delivery delayed' - the new day already known, or
    // one to follow - but no apology: the van turned up. See
    // lib/delivery-delay-email.ts.
    key: 'shop.delivery-missed',
    label: 'Missed delivery rebooked',
    subject: '{{#if hasNewDay}}Your delivery has been rebooked for {{deliveryDayWhen}}{{/if}}{{#if noNewDay}}Your delivery for order {{orderNumber}} is being rebooked{{/if}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>The courier was not able to hand over your delivery for order <strong>{{orderNumber}}</strong>, so it is being rebooked.</p>{{#if hasDelayNote}}<p>{{delayNote}}</p>{{/if}}{{#if hasNewDayOnly}}<p>It is now booked in for <strong>{{deliveryDay}}</strong>. We do not have a time for it yet, and will email you as soon as we do.</p>{{/if}}{{#if hasNewDayWindow}}<p>It is now booked in for <strong>{{deliveryDay}}</strong>, {{deliveryWindow}}.</p>{{/if}}{{#if noNewDay}}<p>We do not have the new delivery date yet. As soon as we do, we will email you with it.</p>{{/if}}{{#if hasParcelItems}}<p><strong>In this delivery:</strong></p>{{parcelItems}}{{/if}}{{#if hasNewDay}}<p>Please make sure somebody is in to take it this time.</p>{{/if}}{{#if hasFaq}}<p><a href="{{faqUrl}}">Questions about your delivery</a> - what happens on the day, and what to do if it does not suit.</p>{{/if}}<p>Thanks - {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'delayNote', 'hasDelayNote', 'deliveryDay', 'deliveryDayWhen', 'deliveryWindow', 'hasNewDay', 'hasNewDayOnly', 'hasNewDayWindow', 'noNewDay', 'parcelItems', 'hasParcelItems', 'carrier', 'hasCarrier', 'faqUrl', 'hasFaq', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // The second half of a missed delivery rebooked with no day: the day, now
    // that there is one - typed in, or booked by the courier's own tracking.
    // See lib/delivery-delay-email.ts.
    key: 'shop.delivery-missed-new-date',
    label: 'Missed delivery: new date',
    subject: 'Your delivery for order {{orderNumber}} has been rebooked',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Your missed delivery for order <strong>{{orderNumber}}</strong> has been rebooked.</p>{{#if hasNewDayOnly}}<p>It is booked in for <strong>{{deliveryDay}}</strong>. We do not have a time for it yet, and will email you as soon as we do.</p>{{/if}}{{#if hasNewDayWindow}}<p>It is booked in for <strong>{{deliveryDay}}</strong>, {{deliveryWindow}}.</p>{{/if}}{{#if hasParcelItems}}<p><strong>Arriving:</strong></p>{{parcelItems}}{{/if}}{{#if hasCarrier}}<p>Coming with {{carrier}}.</p>{{/if}}{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}<p>Please make sure somebody is in to take it this time.</p>{{#if hasFaq}}<p><a href="{{faqUrl}}">Questions about your delivery</a> - what happens on the day, and what to do if it does not suit.</p>{{/if}}<p>Thanks for shopping with {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'deliveryDay', 'deliveryDayWhen', 'deliveryWindow', 'hasNewDayOnly', 'hasNewDayWindow', 'parcelItems', 'hasParcelItems', 'carrier', 'hasCarrier', 'faqUrl', 'hasFaq', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // Some couriers do not book a day with the customer from the shop's end:
    // the customer has to ring or chat and agree one. Sent when staff flag a
    // parcel as needing that, from the order screen - see
    // lib/courier-contact-email.ts. The contact details are the courier's own
    // settings; the chat and phone lines drop out where the courier has none.
    key: 'shop.courier-contact',
    label: 'Contact the courier to arrange delivery',
    subject: 'Please contact {{carrier}} to arrange delivery of order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> is on its way with {{carrier}}, and they need you to get in touch to arrange a delivery day. They will not book one for you, so it is worth doing soon.</p>{{#if hasParcelItems}}<p><strong>In this delivery:</strong></p>{{parcelItems}}{{/if}}{{#if hasContactChat}}<p><a href="{{contactChatUrl}}">Chat to {{carrier}} online</a></p>{{/if}}{{#if hasContactPhone}}<p>Call {{carrier}} on <a href="tel:{{contactPhoneDial}}">{{contactPhone}}</a></p>{{/if}}{{#if hasTrackingNumber}}<p>Your tracking number is <strong>{{trackingNumber}}</strong>. Have it to hand, as {{carrier}} will ask for it.</p>{{/if}}<p>Any trouble, just reply to this email - {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'carrier', 'parcelItems', 'hasParcelItems', 'contactChatUrl', 'hasContactChat', 'contactPhone', 'contactPhoneDial', 'hasContactPhone', 'trackingNumber', 'hasTrackingNumber', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['parcelItems'],
    transactional: false,
  },
  {
    // A failed delivery charge raised on an order after a failed delivery, and the two
    // ways out of it: pay it, or cancel and be refunded less the fee (owed
    // either way - the attempt has happened) and any cancellation charge. See
    // lib/order-charges.ts. Also sent when staff change the fee and choose to
    // tell the customer. {{cancelRefund}} and {{keptTotal}} are worked out at
    // send time, and the whole cancel paragraph drops out where the order has
    // nothing left to refund.
    key: 'shop.charge-raised',
    label: 'Failed delivery charge to pay',
    subject: '{{chargeReason}} to pay on your order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>We tried to deliver your order <strong>{{orderNumber}}</strong>, but could not. The courier charges us for another attempt, so there is a failed delivery charge to pay: <strong>{{chargeTotal}}</strong>{{#if hasChargeTax}} ({{chargeNet}} plus {{chargeTax}} {{taxLabel}}){{/if}}.</p>{{#if hasChargeNote}}<p>{{chargeNote}}</p>{{/if}}{{#if isOnHold}}<p>We have put your order on hold until it is sorted.</p>{{/if}}{{#if hasChargeUrl}}<p><a href="{{chargeUrl}}">Pay it from your order page</a></p>{{/if}}{{#if canCancel}}<p>If you would rather not go ahead, you can cancel the order from the same page instead. The first delivery attempt has already been made, and the courier has charged us for it, so the {{chargeTotal}} failed delivery charge is still due if you cancel.{{/if}}{{#if canCancelWithCharge}} There is also a {{cancellationTotal}} cancellation charge.{{/if}}{{#if canCancelWithChargeNote}} {{cancellationNote}}{{/if}}{{#if canCancel}} We would refund {{cancelRefund}}: the {{paidAmount}} you paid, less {{keptTotal}}.</p>{{/if}}<p>Any questions, just reply to this email - {{shopName}}.</p>',
    mergeTags: ['customerName', 'orderNumber', 'chargeReason', 'chargeNote', 'hasChargeNote', 'chargeNet', 'chargeTax', 'chargeTotal', 'hasChargeTax', 'cancellationTotal', 'hasCancellationCharge', 'cancellationNote', 'hasCancellationNote', 'keptTotal', 'taxLabel', 'chargeUrl', 'hasChargeUrl', 'isOnHold', 'canCancel', 'canCancelWithCharge', 'canCancelWithChargeNote', 'cancelRefund', 'paidAmount', 'shopName', 'orderUrl', 'hasOrderUrl'],
    transactional: false,
  },
  {
    key: 'shop.charge-paid',
    label: 'Failed delivery charge paid',
    subject: 'Thank you - {{chargeReason}} paid on order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Thank you - we have received {{chargeTotal}} for the {{chargeReason}} on your order <strong>{{orderNumber}}</strong>.</p><p>Your order is moving again, and we will be in touch to book the delivery.</p><p>{{shopName}}</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'chargeReason', 'chargeNote', 'hasChargeNote', 'chargeNet', 'chargeTax', 'chargeTotal', 'hasChargeTax', 'cancellationTotal', 'hasCancellationCharge', 'cancellationNote', 'hasCancellationNote', 'keptTotal', 'taxLabel', 'shopName', 'orderUrl', 'hasOrderUrl'],
    transactional: false,
  },
  {
    key: 'shop.charge-order-cancelled',
    label: 'Order cancelled instead of paying the failed delivery charge',
    subject: 'Your order {{orderNumber}} has been cancelled',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>As you asked, we have cancelled your order <strong>{{orderNumber}}</strong>.</p><p>We are refunding <strong>{{refundAmount}}</strong>. That is the {{paidAmount}} you paid, less the {{chargeTotal}} failed delivery charge for the delivery attempt already made{{#if hasCancellationCharge}} and the {{cancellationTotal}} cancellation charge{{/if}}.{{#if hasCancellationNote}} {{cancellationNote}}{{/if}} Refunds usually take a few working days to reach you.</p><p>Sorry it did not work out this time - {{shopName}}.</p>',
    mergeTags: ['customerName', 'orderNumber', 'chargeReason', 'chargeNote', 'hasChargeNote', 'chargeNet', 'chargeTax', 'chargeTotal', 'hasChargeTax', 'cancellationTotal', 'hasCancellationCharge', 'cancellationNote', 'hasCancellationNote', 'keptTotal', 'taxLabel', 'refundAmount', 'paidAmount', 'shopName', 'orderUrl', 'hasOrderUrl'],
    transactional: false,
  },
  {
    // The owner's alert when the customer settles a failed delivery charge themselves,
    // either way. {{chargeOutcome}} is the rest of the sentence, and says what
    // is left for the owner to do.
    key: 'shop.admin-charge-update',
    label: 'Failed delivery charge settled by the customer (admin alert)',
    subject: '{{orderNumber}}: {{chargeReason}} settled by the customer',
    bodyHtml:
      '<p>{{customerName}} ({{customerEmail}}) has {{chargeOutcome}}</p><p>Order <strong>{{orderNumber}}</strong>, {{chargeReason}} of {{chargeTotal}}.</p>{{#if hasAdminOrderUrl}}<p><a href="{{adminOrderUrl}}">Open the order</a></p>{{/if}}',
    mergeTags: ['orderNumber', 'customerName', 'customerEmail', 'chargeReason', 'chargeNote', 'hasChargeNote', 'chargeNet', 'chargeTax', 'chargeTotal', 'hasChargeTax', 'cancellationTotal', 'hasCancellationCharge', 'cancellationNote', 'hasCancellationNote', 'keptTotal', 'taxLabel', 'chargeOutcome', 'adminOrderUrl', 'hasAdminOrderUrl', 'shopName'],
    transactional: false,
  },
  {
    key: 'shop.admin-new-order',
    label: 'New order (admin alert)',
    subject: 'New order received: {{orderNumber}}',
    bodyHtml: '<p>New order <strong>{{orderNumber}}</strong> from {{customerName}} ({{customerEmail}}).</p><p>Total: {{orderTotal}}</p>{{#if hasCustomerReference}}<p>{{customerReferenceLabel}}: <strong>{{customerReference}}</strong></p>{{/if}}',
    mergeTags: ['orderNumber', 'customerName', 'customerEmail', 'orderTotal', 'customerReference', 'customerReferenceLabel', 'shopName', 'hasCustomerReference'],
    transactional: false,
  },
  {
    // The owner's alert for an order nobody has been paid for. Separate from
    // shop.admin-new-order because that one's job is "money is in, get it out
    // of the door" and this one's is "somebody owes you money" - an owner who
    // packs the first one on sight would be packing this one too early.
    key: 'shop.admin-new-order-unpaid',
    label: 'New order, payment still to come (admin alert)',
    subject: 'New order awaiting payment: {{orderNumber}}',
    bodyHtml:
      '<p>New order <strong>{{orderNumber}}</strong> from {{customerName}} ({{customerEmail}}), placed by {{paymentMethod}}.</p><p>Total: {{orderTotal}} - <strong>not paid yet</strong>. They have been emailed how to pay, and the order sits in Awaiting payment until you mark it received.</p>{{orderItems}}{{#if hasCustomerReference}}<p>{{customerReferenceLabel}}: <strong>{{customerReference}}</strong></p>{{/if}}',
    mergeTags: ['orderNumber', 'customerName', 'customerEmail', 'orderTotal', 'orderItems', 'paymentMethod', 'customerReference', 'customerReferenceLabel', 'shopName', 'hasCustomerReference'],
    // The item list is a table this module builds itself, photographs and
    // all, with every value escaped on the way in - see
    // lib/order-items-email.ts. As a plain value its markup would arrive as
    // visible angle brackets.
    rawTags: ['orderItems'],
    transactional: false,
  },
  {
    key: 'shop.low-stock',
    label: 'Low stock (admin alert)',
    subject: 'Low stock alert: {{productName}}',
    bodyHtml: '<p>{{productName}} is running low on stock ({{stockCount}} remaining).</p>',
    mergeTags: ['productName', 'stockCount', 'shopName'],
    transactional: false,
  },
  {
    key: 'shop.back-in-stock',
    label: 'Back in stock',
    subject: '{{productName}} is back in stock',
    bodyHtml:
      '<p>Good news - {{productName}} is back in stock.</p><p><a href="{{productUrl}}">View product</a></p><p><a href="{{unsubscribeUrl}}">Unsubscribe from this alert</a></p>',
    mergeTags: ['productName', 'productUrl', 'unsubscribeUrl', 'shopName'],
    // Without the unsubscribe link this is an alert nobody can get out of, so
    // it is the one shop email an edit is not allowed to strip.
    requiredTags: ['unsubscribeUrl'],
    transactional: false,
  },
  {
    key: 'shop.import-complete',
    label: 'Import complete (admin alert)',
    subject: 'Product import complete: {{createdCount}} created, {{updatedCount}} updated',
    bodyHtml: '<p>Your product import has finished.</p><p>Created: {{createdCount}}, Updated: {{updatedCount}}, Skipped: {{skippedCount}}.</p>',
    mergeTags: ['createdCount', 'updatedCount', 'skippedCount', 'shopName'],
    transactional: false,
  },
  // Cancel and return requests. One template per stage rather than one with
  // three branches: an owner rewriting "we have your request" should not risk
  // rewording "we have said no" by accident.
  {
    key: 'shop.request-received',
    label: 'Cancel or return request received',
    subject: "We've got your {{requestType}} request for order {{orderNumber}}",
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Thanks - we have your {{requestType}} request for order <strong>{{orderNumber}}</strong> and someone will look at it shortly.</p><p>Reason given: {{requestReason}}</p>{{#if hasItems}}<p><strong>Items:</strong></p><p>{{requestItems}}</p>{{/if}}<p>We will email you as soon as there is a decision.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'requestType', 'requestReason', 'requestItems', 'shopName', 'hasItems', 'orderUrl', 'hasOrderUrl'],
    transactional: false,
  },
  {
    key: 'shop.request-approved',
    label: 'Cancel or return request approved',
    subject: 'Your {{requestType}} request for order {{orderNumber}} is approved',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Good news - we have approved your {{requestType}} request for order <strong>{{orderNumber}}</strong>.</p>{{#if hasAdminNote}}<p>{{adminNote}}</p>{{/if}}{{#if hasReturnCharge}}<p>As we mentioned when you ordered, there is a charge of {{returnCharge}} for collecting this, which we have kept back from what goes to you.</p>{{/if}}{{#if hasRefund}}<p>A refund of {{refundAmount}} is on its way back to you. Depending on your bank it can take a few working days to show up.</p>{{/if}}<p>Thanks for your patience.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'requestType', 'adminNote', 'refundAmount', 'returnCharge', 'shopName', 'hasAdminNote', 'hasRefund', 'hasReturnCharge', 'orderUrl', 'hasOrderUrl'],
    transactional: false,
  },
  {
    key: 'shop.request-declined',
    label: 'Cancel or return request declined',
    subject: 'About your {{requestType}} request for order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>We have looked at your {{requestType}} request for order <strong>{{orderNumber}}</strong>, and unfortunately we are not able to accept it this time.</p>{{#if hasAdminNote}}<p>{{adminNote}}</p>{{/if}}<p>If you think that is wrong, reply to this email and we will take another look.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'requestType', 'adminNote', 'shopName', 'hasAdminNote', 'orderUrl', 'hasOrderUrl'],
    transactional: false,
  },
  // A refund the buyer has no paperwork for is the next support ticket, and a
  // business buyer's own accountant will want the document rather than a line
  // on a card statement. Transactional: it is the record of money moving, not
  // marketing, so it goes out whether or not they take our newsletters.
  {
    key: 'shop.credit-note-issued',
    label: 'Credit note issued',
    subject: 'Credit note {{creditNoteNumber}} for order {{orderNumber}}',
    // The document travels with this one rather than sitting behind a link.
    // Whoever files a refund wants a file, and the link was a step too many -
    // the same lesson the proforma and the invoice both taught. The link block
    // is the fallback for a shop with PDFs switched off, or a printer having a
    // bad day: a customer with neither the file nor the link has nothing.
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>We have refunded {{creditAmount}} against order <strong>{{orderNumber}}</strong>, and here is the credit note for your records.</p>{{#if hasReason}}<p>Reason: {{creditReason}}</p>{{/if}}{{#if hasCreditNotePdf}}<p>Credit note <strong>{{creditNoteNumber}}</strong> is attached to this email as a PDF.</p>{{/if}}{{#if hasCreditNoteLink}}<p><a href="{{creditNoteUrl}}">View credit note {{creditNoteNumber}}</a></p>{{/if}}<p>Depending on your bank the money can take a few working days to show up.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    // {{creditReason}} already ends with a sentence about any cancellation
    // charge kept back; {{cancellationCharge}} and {{#if hasCancellationCharge}}
    // are there for an owner who would rather say it their own way.
    mergeTags: ['customerName', 'orderNumber', 'creditNoteNumber', 'creditNoteUrl', 'creditAmount', 'creditReason', 'hasReason', 'cancellationCharge', 'hasCancellationCharge', 'hasCreditNotePdf', 'hasCreditNoteLink', 'invoiceNumber', 'shopName', 'orderUrl', 'hasOrderUrl'],
    transactional: true,
  },
  // The pair of documents raised when the company on an invoice changes. One
  // email, not two: a bare "credit note issued" reads as money coming back, and
  // nothing is coming back here - the sale is unchanged, only the name on the
  // paperwork. Transactional: it is the record of documents that replace ones
  // the buyer's accounts department has already filed.
  //
  // BOTH documents travel with it as files, and neither is linked. The credit
  // note is not a courtesy copy here: it is the thing that cancels a document
  // the buyer's accounts department has already filed, and it is no use to them
  // as a page somebody has to visit and save from. `invoiceUrl` and
  // `creditNoteUrl` stay offered as tags for an owner who wants them back.
  {
    key: 'shop.invoice-reissued',
    label: 'Invoice reissued in a new name',
    subject: 'New invoice {{invoiceNumber}} for order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>You asked us to change the company on your paperwork for order <strong>{{orderNumber}}</strong> to <strong>{{companyName}}</strong>.</p><p>We cannot rewrite an invoice that has already gone out, so we have done it the proper way instead: credit note <strong>{{creditNoteNumber}}</strong> cancels invoice {{oldInvoiceNumber}}, and invoice <strong>{{invoiceNumber}}</strong> replaces it in the new name.</p><p>Nothing about what you paid has changed, and there is nothing for you to do. Your accounts department will want both.</p>{{#if hasInvoicePdf}}<p>Invoice <strong>{{invoiceNumber}}</strong> is attached to this email as a PDF.</p>{{/if}}{{#if hasCreditNotePdf}}<p>Credit note <strong>{{creditNoteNumber}}</strong> is attached to this email as a PDF.</p>{{/if}}{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'companyName', 'oldInvoiceNumber', 'creditNoteNumber', 'invoiceNumber', 'invoiceUrl', 'creditNoteUrl', 'hasInvoicePdf', 'hasCreditNotePdf', 'shopName', 'orderUrl', 'hasOrderUrl'],
    transactional: true,
  },
  {
    key: 'shop.admin-new-request',
    label: 'New cancel or return request (admin alert)',
    subject: 'New {{requestType}} request: order {{orderNumber}}',
    bodyHtml:
      '<p>{{customerName}} ({{customerEmail}}) has asked for a {{requestType}} on order <strong>{{orderNumber}}</strong>.</p><p>Reason: {{requestReason}}</p>{{#if hasItems}}<p><strong>Items:</strong></p><p>{{requestItems}}</p>{{/if}}{{#if hasCustomerNote}}<p>They said: {{customerNote}}</p>{{/if}}',
    mergeTags: ['orderNumber', 'customerName', 'customerEmail', 'requestType', 'requestReason', 'requestItems', 'customerNote', 'shopName', 'hasCustomerNote', 'hasItems'],
    transactional: false,
  },
  // Damage, which is not a return and does not sound like one. Four of its own
  // rather than three shared ones: "we have approved your damage request" is
  // not a sentence anybody would write, and an owner softening the wording of a
  // decline must be able to do it without touching the apology.
  //
  // Transactional, all of them, unlike the request emails above. A customer who
  // has told a shop something arrived broken is owed the answer whatever they
  // think of its newsletter.
  {
    key: 'shop.damage-received',
    // Covers every kind of issue report - damage, something missing, anything
    // else - so the default wording says "report" and lets {{requestReason}}
    // say which. The key keeps its old name so an owner's own wording survives.
    label: 'Issue reported',
    subject: "We've got your report about order {{orderNumber}}",
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Thanks for telling us - sorry about this. We have your report for order <strong>{{orderNumber}}</strong>{{#if hasPhotos}} along with your photographs ({{photoCount}}){{/if}}, and someone will look at it shortly.</p><p>What you told us: {{requestReason}}</p>{{#if hasItems}}<p><strong>Affected:</strong></p><p>{{requestItems}}</p>{{/if}}<p>Please hold on to the packaging until you hear from us - it is often the fastest way to settle what happened.</p>{{#if hasPhotoRequest}}<p><strong>Could you send us a photograph?</strong> It helps us put this right as quickly as we can.</p>{{/if}}{{#if hasPhotoRequestNote}}<p>What we need to see: {{photoRequestNote}}</p>{{/if}}{{#if hasAddPhotosUrl}}<p><a href="{{addPhotosUrl}}">Add your photographs to the report</a>, or reply to this email with them attached.</p>{{/if}}{{#if hasNoAddPhotosUrl}}<p>Just reply to this email with them attached.</p>{{/if}}{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'requestReason', 'requestItems', 'photoCount', 'photoRequestNote', 'addPhotosUrl', 'shopName', 'hasItems', 'hasPhotos', 'hasPhotoRequest', 'hasPhotoRequestNote', 'hasAddPhotosUrl', 'hasNoAddPhotosUrl', 'orderUrl', 'hasOrderUrl'],
    transactional: true,
  },
  {
    key: 'shop.damage-resolved',
    label: 'Damage report - putting it right',
    subject: 'Sorting out the damage to order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Thanks for your patience - we have looked at what you sent us about order <strong>{{orderNumber}}</strong> and we are putting it right.</p>{{#if hasAdminNote}}<p>{{adminNote}}</p>{{/if}}{{#if hasRefund}}<p>A refund of {{refundAmount}} is on its way back to you. Depending on your bank it can take a few working days to show up.</p>{{/if}}<p>Sorry again for the trouble.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'adminNote', 'refundAmount', 'shopName', 'hasAdminNote', 'hasRefund', 'orderUrl', 'hasOrderUrl'],
    transactional: true,
  },
  // The two a replacement sends. Neither borrows the order wording: the order
  // emails all start from the premise that the customer bought something, and
  // every one of those sentences is wrong for a part being sent out to put an
  // earlier order right. "Thanks for your order, total £0.00" reads as a second
  // mistake on top of the one they reported.
  {
    key: 'shop.replacement-sent',
    label: 'Replacement on its way',
    subject: 'A replacement for order {{parentOrderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Sorry about the trouble with order <strong>{{parentOrderNumber}}</strong>. We are sending you a replacement.</p>{{orderItems}}<p>We will be in touch again the moment it leaves us{{#if hasOrderUrl}}, and you can follow it at <a href="{{orderUrl}}">{{orderUrl}}</a>{{/if}}.</p>{{#if hasParentOrderUrl}}<p>Everything about the original is on <a href="{{parentOrderUrl}}">order {{parentOrderNumber}}</a>.</p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'parentOrderNumber', 'parentOrderUrl', 'orderItems', 'shopName', 'orderUrl', 'hasOrderUrl', 'hasParentOrderUrl'],
    // Same self-built table as the confirmation, escaped on the way in.
    rawTags: ['orderItems'],
    // Somebody who reported a broken chair is owed this whatever they think of
    // the newsletter.
    transactional: true,
  },
  {
    key: 'shop.replacement-dispatched',
    label: 'Replacement dispatched',
    subject: 'Your replacement for order {{parentOrderNumber}} is on its way',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>The replacement for order <strong>{{parentOrderNumber}}</strong> has left us.</p>{{orderItems}}{{#if hasCarrier}}<p>Courier: {{carrier}}</p>{{/if}}{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}{{#if hasTracking}}<p>Tracking: {{trackingNumber}}</p>{{/if}}{{#if hasTrackingLinks}}{{trackingLinks}}{{/if}}{{#if hasDeliveryDay}}<p>Delivery is booked for <strong>{{deliveryWhen}}</strong>.</p>{{/if}}{{#if hasOrderUrl}}<p>Follow it at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}{{#if hasParentOrderUrl}}<p>Everything about the original is on <a href="{{parentOrderUrl}}">order {{parentOrderNumber}}</a>.</p>{{/if}}<p>Sorry again for the bother.</p>',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'parentOrderNumber', 'parentOrderUrl', 'orderItems', 'carrier', 'trackingNumber', 'trackingUrl', 'trackingLinks', 'deliveryDay', 'deliveryWindow', 'deliveryWhen', 'hasDeliveryDay', 'hasDeliveryWindow', 'shopName', 'hasCarrier', 'hasTracking', 'hasTrackingUrl', 'hasTrackingLinks', 'orderUrl', 'hasOrderUrl', 'hasParentOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl'],
    // The booked day and the tracking links were always passed in (the send in
    // lib/shipment-email.ts fills the same values as STATUS_SHIPPED) but the
    // wording never printed them, so a replacement went out with no day on it.
    // trackingLinks is the escaped per-parcel block from lib/order-status.ts.
    rawTags: ['orderItems', 'trackingLinks'],
    transactional: true,
  },
  {
    // The follow-up to a dispatch note that could not carry a tracking number
    // because there was not one yet. Transactional: somebody waiting in for a
    // delivery is owed it whatever they think of the newsletter.
    key: 'shop.tracking-added',
    label: 'Tracking added after dispatch',
    subject: 'Tracking for your order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> is already on its way, and we now have the tracking for it.</p>{{#if hasCarrier}}<p>Courier: {{carrier}}</p>{{/if}}{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}{{#if hasTrackingNumber}}<p>Tracking: <strong>{{trackingNumber}}</strong></p>{{/if}}{{#if hasTrackingUrl}}<p><a href="{{trackingUrl}}">Follow your parcel</a></p>{{/if}}{{#if hasDeliveryDay}}<p>Delivery is booked for <strong>{{deliveryWhen}}</strong>.</p>{{/if}}{{orderItems}}{{#if hasOrderUrl}}<p>Everything about this order is at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'orderItems', 'carrier', 'trackingNumber', 'trackingUrl', 'deliveryDay', 'deliveryWindow', 'deliveryWhen', 'hasDeliveryDay', 'hasDeliveryWindow', 'shopName', 'hasCarrier', 'hasTrackingNumber', 'hasTrackingUrl', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['orderItems'],
    transactional: true,
  },
  {
    // Staff changed the delivery address, the delivery instructions or both,
    // and chose to tell the customer. One template for all three: the flags
    // hasAddressChange and hasInstructionsChange gate their halves, and
    // hasBothChanges puts the "and" in the subject. Core's {{#if}} neither
    // nests nor has an else, hence flags rather than wording. The new address
    // and instructions go in as raw HTML built (and escaped) by
    // lib/address-updated-email.ts. Transactional: somebody whose parcel is
    // going somewhere new is owed the sentence whatever they think of the
    // newsletter.
    key: 'shop.address-updated',
    label: 'Delivery address or instructions updated',
    subject: 'Delivery {{#if hasAddressChange}}address{{/if}}{{#if hasBothChanges}} and {{/if}}{{#if hasInstructionsChange}}instructions{{/if}} updated for order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>We have updated the delivery details on your order <strong>{{orderNumber}}</strong>.</p>{{#if hasAddressChange}}<p>It will now be delivered to:</p>{{newAddress}}{{/if}}{{#if hasNewInstructions}}<p>The {{instructionsLabel}} we have for the driver are now:</p>{{newDeliveryInstructions}}{{/if}}{{#if hasInstructionsRemoved}}<p>We no longer have any {{instructionsLabel}} for the driver on this order.</p>{{/if}}<p>If that does not look right, reply to this email as soon as you can and we will put it straight.</p><p>Thanks - {{shopName}}.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'newAddress', 'newDeliveryInstructions', 'instructionsLabel', 'hasAddressChange', 'hasInstructionsChange', 'hasNewInstructions', 'hasInstructionsRemoved', 'hasBothChanges', 'shopName', 'orderUrl', 'hasOrderUrl'],
    rawTags: ['newAddress', 'newDeliveryInstructions'],
    transactional: true,
  },
  {
    key: 'shop.replacement-tracking-added',
    label: 'Replacement - tracking added after dispatch',
    subject: 'Tracking for your replacement from order {{parentOrderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>The replacement for order <strong>{{parentOrderNumber}}</strong> is already on its way, and we now have the tracking for it.</p>{{#if hasCarrier}}<p>Courier: {{carrier}}</p>{{/if}}{{#if hasSeveralParcels}}<p>It is coming in <strong>{{parcelCount}} parcels</strong>, and the courier may bring them separately, so please do not worry if they do not all turn up together. Your order page shows where each one has got to.</p>{{/if}}{{#if hasTrackingNumber}}<p>Tracking: <strong>{{trackingNumber}}</strong></p>{{/if}}{{#if hasTrackingUrl}}<p><a href="{{trackingUrl}}">Follow your parcel</a></p>{{/if}}{{#if hasDeliveryDay}}<p>Delivery is booked for <strong>{{deliveryWhen}}</strong>.</p>{{/if}}{{orderItems}}{{#if hasOrderUrl}}<p>Or follow it at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}{{#if hasParentOrderUrl}}<p>Everything about the original is on <a href="{{parentOrderUrl}}">order {{parentOrderNumber}}</a>.</p>{{/if}}',
    mergeTags: ['parcelCount', 'hasSeveralParcels', 'customerName', 'orderNumber', 'parentOrderNumber', 'parentOrderUrl', 'orderItems', 'carrier', 'trackingNumber', 'trackingUrl', 'deliveryDay', 'deliveryWindow', 'deliveryWhen', 'hasDeliveryDay', 'hasDeliveryWindow', 'shopName', 'hasCarrier', 'hasTrackingNumber', 'hasTrackingUrl', 'orderUrl', 'hasOrderUrl', 'hasParentOrderUrl'],
    rawTags: ['orderItems'],
    transactional: true,
  },
  {
    // The last word on it, sent when the courier says the part arrived and the
    // replacement closes itself. Deliberately not 'shop.status-completed': that
    // one thanks somebody for shopping, which is the wrong sentence to end a
    // complaint on.
    key: 'shop.replacement-delivered',
    label: 'Replacement delivered',
    subject: 'Your replacement for order {{parentOrderNumber}} has arrived',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>The replacement for order <strong>{{parentOrderNumber}}</strong> has been delivered{{#if hasDeliveredOn}} on {{deliveredOn}}{{/if}}{{#if hasSignedBy}}, signed for by {{signedBy}}{{/if}}.</p>{{orderItems}}{{#if hasParentOrderUrl}}<p>Everything about the original is on <a href="{{parentOrderUrl}}">order {{parentOrderNumber}}</a>.</p>{{/if}}<p>That should be the end of it - but if anything is still not right, reply to this email and we will sort it out.</p>',
    mergeTags: ['customerName', 'orderNumber', 'parentOrderNumber', 'parentOrderUrl', 'orderItems', 'deliveredOn', 'signedBy', 'shopName', 'hasDeliveredOn', 'hasSignedBy', 'orderUrl', 'hasOrderUrl', 'hasParentOrderUrl', 'reportIssueUrl', 'hasReportIssueUrl'],
    rawTags: ['orderItems'],
    transactional: true,
  },
  {
    key: 'shop.damage-declined',
    label: 'Damage report - not something we can put right',
    subject: 'About the damage you reported on order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>We have looked carefully at what you sent us about order <strong>{{orderNumber}}</strong>, and we are afraid this is not something we can put right.</p>{{#if hasAdminNote}}<p>{{adminNote}}</p>{{/if}}<p>If there is something we have missed, reply to this email and we will take another look.</p>{{#if hasOrderUrl}}<p>Keep track of your order at <a href="{{orderUrl}}">{{orderUrl}}</a></p>{{/if}}',
    mergeTags: ['customerName', 'orderNumber', 'adminNote', 'shopName', 'hasAdminNote', 'orderUrl', 'hasOrderUrl'],
    transactional: true,
  },
  {
    // The shop asking for photographs on an issue report once it has looked.
    // Two ways to answer, both in the default wording: the link straight to the
    // report's upload form on their order page, and replying with the pictures
    // attached - for the customer who would rather not, or the shop with guest
    // tracking switched off, where the link's whole line drops out.
    // Transactional: it is about a problem with something they bought.
    key: 'shop.issue-photos-requested',
    label: 'Issue report - photographs asked for',
    subject: 'Could you send us a photograph? Order {{orderNumber}}',
    bodyHtml:
      '<p>Hi {{customerName}},</p><p>Thanks for your report about order <strong>{{orderNumber}}</strong>. To help us put it right as quickly as we can, could you send us a photograph or two?</p>{{#if hasPhotoRequestNote}}<p><strong>What we need to see:</strong> {{photoRequestNote}}</p>{{/if}}{{#if hasItems}}<p><strong>Your report:</strong> {{requestReason}} - {{requestItems}}</p>{{/if}}{{#if hasAddPhotosUrl}}<p><a href="{{addPhotosUrl}}">Add your photographs to the report</a> - the link takes you straight to it.</p><p>Or, if it is easier, just reply to this email with them attached.</p>{{/if}}{{#if hasNoAddPhotosUrl}}<p>Just reply to this email with them attached.</p>{{/if}}<p>Thank you - and sorry again for the bother.</p>',
    mergeTags: ['customerName', 'orderNumber', 'requestReason', 'requestItems', 'photoRequestNote', 'addPhotosUrl', 'shopName', 'hasItems', 'hasPhotoRequestNote', 'hasAddPhotosUrl', 'hasNoAddPhotosUrl', 'orderUrl', 'hasOrderUrl'],
    transactional: true,
  },
  {
    // Tells the shop photographs have arrived on a report, so it does not sit
    // waiting for somebody to happen to open it. Internal alert.
    key: 'shop.admin-issue-photos-added',
    label: 'Photographs added to an issue report (admin alert)',
    subject: 'New photographs on the report for order {{orderNumber}}',
    bodyHtml:
      '<p>{{customerName}} ({{customerEmail}}) has added {{photoCount}} photograph(s) to their report on order <strong>{{orderNumber}}</strong> ({{requestReason}}). The report now has {{totalPhotoCount}} in all.</p><p>They are on the report under Shop &rarr; Cancellations &amp; returns.</p>',
    mergeTags: ['orderNumber', 'customerName', 'customerEmail', 'requestReason', 'photoCount', 'totalPhotoCount', 'shopName'],
    transactional: false,
  },
  {
    key: 'shop.admin-new-damage',
    label: 'Issue reported (admin alert)',
    subject: 'Issue reported: order {{orderNumber}}',
    bodyHtml:
      '<p>{{customerName}} ({{customerEmail}}) has reported an issue on order <strong>{{orderNumber}}</strong>.</p><p>What they said: {{requestReason}}</p>{{#if hasItems}}<p><strong>Affected:</strong></p><p>{{requestItems}}</p>{{/if}}{{#if hasCustomerNote}}<p>They added: {{customerNote}}</p>{{/if}}<p>Photographs: {{photoCount}}. They are on the report under Shop &rarr; Cancellations &amp; returns.</p>',
    mergeTags: ['orderNumber', 'customerName', 'customerEmail', 'requestReason', 'requestItems', 'customerNote', 'photoCount', 'shopName', 'hasCustomerNote', 'hasItems', 'hasPhotos'],
    transactional: false,
  },
  {
    // Tells the shop somebody has asked something on a product page. Goes only to
    // the address typed into Shop settings, and only on a shop that typed one.
    // Not transactional - it is an internal alert, not a message to a customer.
    key: 'shop.product-question-received',
    label: 'Product question asked (admin alert)',
    subject: 'A question about {{productName}}',
    bodyHtml:
      '<p>{{askerName}} ({{askerEmail}}) has asked a question about <strong>{{productName}}</strong>.</p><p>{{questionBody}}</p>{{#if hasAdminUrl}}<p>Answer it under Shop &rarr; Catalogue &rarr; Questions: <a href="{{adminUrl}}">{{adminUrl}}</a></p>{{/if}}',
    mergeTags: ['productName', 'productUrl', 'askerName', 'askerEmail', 'questionBody', 'adminUrl', 'shopName', 'hasAdminUrl'],
    // The question is typed by a stranger. It is escaped where it is built (see
    // lib/product-question-emails.ts) and handed over raw only so the line breaks
    // they typed survive as <br />.
    rawTags: ['questionBody'],
    transactional: false,
  },
  {
    // The answer itself, going back to whoever asked. Transactional without
    // argument: they asked us a question and gave us an address to reply to, and
    // this is nothing but the reply.
    key: 'shop.product-question-answered',
    label: 'Product question answered',
    subject: 'Your question about {{productName}}',
    bodyHtml:
      '<p>Hi {{askerName}},</p><p>You asked us about <strong>{{productName}}</strong>:</p><blockquote style="margin:0 0 16px;padding:8px 16px;border-left:3px solid #ddd;color:#555">{{questionBody}}</blockquote><p>{{answerBody}}</p>{{#if hasProductUrl}}<p><a href="{{productUrl}}">{{productName}}</a></p>{{/if}}<p>If that has not covered it, just reply to this email.</p>',
    mergeTags: ['productName', 'productUrl', 'askerName', 'questionBody', 'answerBody', 'shopName', 'hasProductUrl'],
    // Both carry line breaks somebody typed and both are escaped before they get
    // here - the question by a stranger, the answer by whoever wrote it.
    rawTags: ['questionBody', 'answerBody'],
    transactional: true,
  },
]

/** shp_email_templates.trigger to the key core knows it by. The trigger names
 * stay: they are all over the shop's own call sites and the order email log. */
export const SHOP_TRIGGER_TO_TEMPLATE_KEY: Record<string, string> = {
  CREDIT_NOTE_ISSUED: 'shop.credit-note-issued',
  INVOICE_REISSUED: 'shop.invoice-reissued',
  ORDER_CONFIRMED: 'shop.order-confirmed',
  ORDER_PLACED_UNPAID: 'shop.order-placed-unpaid',
  PAYMENT_REMINDER: 'shop.payment-reminder',
  PAYMENT_RECEIVED: 'shop.payment-received',
  STATUS_PROCESSING: 'shop.status-processing',
  STATUS_PREPARING: 'shop.status-preparing',
  STATUS_SHIPPED: 'shop.status-shipped',
  STATUS_COMPLETED: 'shop.status-completed',
  STATUS_CANCELLED: 'shop.status-cancelled',
  PARTIAL_SHIPPED: 'shop.partial-shipped',
  PARTIAL_DELIVERED: 'shop.partial-delivered',
  ORDER_DELIVERED: 'shop.order-delivered',
  DELIVERY_SLOT_CONFIRMED: 'shop.delivery-slot-confirmed',
  DELIVERY_DAY_BOOKED: 'shop.delivery-day-booked',
  DELIVERY_DAY_CHANGED: 'shop.delivery-day-changed',
  DELIVERY_FAILED: 'shop.delivery-failed',
  DELIVERY_RUNNING_LATE: 'shop.delivery-running-late',
  DELIVERY_DELAYED: 'shop.delivery-delayed',
  DELIVERY_NEW_DATE: 'shop.delivery-new-date',
  DELIVERY_MISSED: 'shop.delivery-missed',
  DELIVERY_MISSED_NEW_DATE: 'shop.delivery-missed-new-date',
  COURIER_CONTACT: 'shop.courier-contact',
  CHARGE_RAISED: 'shop.charge-raised',
  CHARGE_PAID: 'shop.charge-paid',
  CHARGE_ORDER_CANCELLED: 'shop.charge-order-cancelled',
  ADMIN_CHARGE_UPDATE: 'shop.admin-charge-update',
  ADMIN_NEW_ORDER: 'shop.admin-new-order',
  ADMIN_NEW_ORDER_UNPAID: 'shop.admin-new-order-unpaid',
  LOW_STOCK: 'shop.low-stock',
  BACK_IN_STOCK: 'shop.back-in-stock',
  IMPORT_COMPLETE: 'shop.import-complete',
  REQUEST_RECEIVED: 'shop.request-received',
  REQUEST_APPROVED: 'shop.request-approved',
  REQUEST_DECLINED: 'shop.request-declined',
  ADMIN_NEW_REQUEST: 'shop.admin-new-request',
  DAMAGE_RECEIVED: 'shop.damage-received',
  DAMAGE_RESOLVED: 'shop.damage-resolved',
  DAMAGE_DECLINED: 'shop.damage-declined',
  ADMIN_NEW_DAMAGE: 'shop.admin-new-damage',
  ISSUE_PHOTOS_REQUESTED: 'shop.issue-photos-requested',
  ADMIN_ISSUE_PHOTOS_ADDED: 'shop.admin-issue-photos-added',
  REPLACEMENT_SENT: 'shop.replacement-sent',
  REPLACEMENT_DISPATCHED: 'shop.replacement-dispatched',
  REPLACEMENT_DELIVERED: 'shop.replacement-delivered',
  TRACKING_ADDED: 'shop.tracking-added',
  ADDRESS_UPDATED: 'shop.address-updated',
  REPLACEMENT_TRACKING_ADDED: 'shop.replacement-tracking-added',
}
