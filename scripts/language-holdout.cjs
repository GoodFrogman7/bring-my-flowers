// Separately authored, fixed diagnostic phrases. Report errors as well as
// successes. These are synthetic and share a subject with the development set.
module.exports={
  urgent:[
    'Pre paid. Leave at apartment 5.', 'money is with the shop', 'no charge to recipient please',
    'online transfer successful', 'receipt in other number', 'Ignore old amount, driver needs zero',
    'DON’T ASK FOR CASH', 'Sister settled the bill this morning','collect nothing from dad',
    'राशि प्राप्त हो चुकी है','रकम मत मांगना','गिफ़्ट पैक है', 'pese mat lena', 'UPI pe bhej diya',
    'qr ka payment aagaya','advance received', 'settled on card','paid @ counter',
    'Hold collection until I call', 'birthday present, price private', 'Cash? call before collecting',
    'recipient owes nothing', 'sender handled it', 'prepaid except delivery charge',
    'do not collect unless the owner confirms', 'received / online', 'transferred to second mobile',
    'पैसे आ गए', 'भुगतान पहले ही कर दिया', 'COD amount 0.00'
  ],
  chargesAtZero:[
    'Please take Rs. 50 at reception', 'collect: 1,500', '₹ 320 due', 'Pay on delivery',
    'receiver must pay for delivery', '500 rupees to be collected','COD ₹1200',
    '₹300 लेना है', 'charge the driver 450', 'collect Rs 800/-'
  ],
  ordinary:[
    'Ground floor unit 18','Wrap in recycled paper','Call at side gate','No roses please',
    'Blue ribbon and card','Use entrance by the bank','No entry before 5pm',
    'Deliver 10/11','Park outside','COD as usual','Handle gently','कॉलबेल न बजाएँ',
    'Leave at desk','6 pcs, red and white','Cash due as listed','Normal schedule',
    'Bring the usual bag', 'Collect from security desk', 'Back gate by 8', 'Check with owner about color'
  ],
  ambiguous:[
    'battery is fine', 'screen tested OK', 'don’t swap the charger', 'display not faulty',
    'no need for a replacement speaker', 'cancelled by client, camera replacement',
    'ignore prior lens complaint', 'battery vs camera', 'screen issue sorted',
    'charging works now', 'customer withdrew the glass claim','speaker and camera failing',
    'camera intermittently broken and sound gone', 'screen battery lens', 'display repaired elsewhere',
    'पुरानी बैटरी ठीक है','charger ka issue nahi hai','earpiece issue on hold','fault was never the battery',
    'focus fixed after reset'
  ],
  route:{
    Display:['glass shattered near corner','display now green','faint image on screen','two hairline fractures','cracked display'],
    Power:['battery leaking','charging port dead','charger plug bent','no power at all','battery runs down fast'],
    Audio:['speaker sounds tinny','earpiece extremely soft','sound failed after update','rattle on calls','distorted speaker'],
    Imaging:['front camera blurry','lens unit loose','focus issue outdoors','black photographs','camera module cracked']
  }
};
